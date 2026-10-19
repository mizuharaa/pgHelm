import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pino } from 'pino';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionSource, dispatchOnce } from '../../src/dispatcher.js';
import { runExecutionWorker } from '../../src/execution.js';
import type { HandlerRegistry } from '../../src/handlers.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>;
let worker: ReturnType<typeof createPool>;
let workerUrl: string;
let nextShard = 0;
const source = { queue: 'execution_fixture', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 32, maxBatchEvents: 500, pollMs: 100 };
const logger = pino({ level: 'silent' });
const root = resolve(import.meta.dirname, '../..');

beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri(), { max: 6 });
  await migrate(admin);
  await provisionSource(admin, source);
  await admin.query(await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE execution_worker LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_worker TO execution_worker");
  await admin.query('CREATE TABLE public.execution_effect(scope text,key text,PRIMARY KEY(scope,key))');
  const url = new URL(container.getConnectionUri());
  url.username = 'execution_worker'; url.password = 'synthetic_only'; workerUrl = url.toString();
  worker = createPool(workerUrl, { max: 4 });
});
afterAll(async () => { await worker?.end(); await admin?.end(); await container?.stop(); });

async function until(check: () => Promise<boolean>, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await delay(15); }
  throw new Error('Execution observation deadline exceeded');
}
async function publish(shard: number, uppercaseId = false) {
  let groupingKey = '';
  for (let n = 0; ; n++) {
    groupingKey = `execution-${shard}-${n}`;
    if (createHash('sha256').update(groupingKey).digest().readUInt32BE(0) % source.shardCount === shard) break;
  }
  const generated = randomUUID();
  const jobId = uppercaseId ? generated.toUpperCase() : generated;
  await admin.query("SELECT pgque.send($1,'pghelm.job',$2)", [source.queue, JSON.stringify({ jobId,
    jobType: 'demo.text', schemaVersion: 1, idempotencyScope: source.generation, idempotencyKey: jobId,
    groupingKey, createdAt: '2026-10-19T00:00:00.000Z', payload: { text: 'deterministic test' } })]);
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
  expect(await dispatchOnce(admin, source)).toMatchObject({ accepted: 1 });
  return jobId;
}
function run(shard: number, handlers: HandlerRegistry, handlerTimeoutMs = 2000, database = worker) {
  const stop = new AbortController();
  const promise = runExecutionWorker(database, { databaseUrl: workerUrl, poolMax: 4, shardId: shard,
    ttlMs: 1500, renewMs: 200, pollMs: 20, handlerTimeoutMs }, handlers, stop.signal, logger);
  void promise.catch(() => undefined);
  return { stop, promise };
}
async function terminal(job: string) {
  return (await admin.query('SELECT * FROM pghelm.terminal WHERE job_id=$1', [job])).rows[0];
}

it('rejects missing execution privileges before acquiring a lease or starting an attempt', async () => {
  const shard = nextShard++, job = await publish(shard);
  await admin.query('REVOKE EXECUTE ON FUNCTION pghelm.fail_attempt(integer,uuid,bigint,uuid,text) FROM pghelm_worker');
  let calls = 0;
  const running = run(shard, { 'demo.text': async () => { calls++; throw new Error('synthetic failure'); } });
  try {
    await expect(running.promise).rejects.toThrow('WORKER_PRIVILEGES_MISSING');
    expect(calls).toBe(0);
    expect((await admin.query('SELECT owner,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0])
      .toEqual({ owner: null, active_attempt_id: null });
    expect((await admin.query('SELECT 1 FROM pghelm.attempt WHERE job_id=$1', [job])).rowCount).toBe(0);
  } finally {
    running.stop.abort();
    await running.promise.catch(() => undefined);
    await admin.query('GRANT EXECUTE ON FUNCTION pghelm.fail_attempt(integer,uuid,bigint,uuid,text) TO pghelm_worker');
  }
});

it('executes a typed handler under restricted credentials and commits one durable success', async () => {
  const shard = nextShard++, job = await publish(shard);
  const seen: string[] = [];
  const running = run(shard, { 'demo.text': async (payload, context) => {
    expect(payload.text).toBe('deterministic test');
    expect(context.idempotencyScope).toBe(source.generation);
    expect(context.idempotencyKey).toBe(job);
    seen.push(context.jobId);
  } });
  try {
    await until(async () => Boolean(await terminal(job)));
    expect(await terminal(job)).toMatchObject({ kind: 'success' });
    expect(seen).toEqual([job]);
  } finally { running.stop.abort(); await running.promise; }
  expect((await admin.query('SELECT owner FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.owner).toBeNull();
});

it('regression: accepts uppercase UUID envelopes without changing the idempotency key', async () => {
  const shard = nextShard++, job = await publish(shard, true);
  let calls = 0;
  const running = run(shard, { 'demo.text': async (_payload, context) => {
    calls++;
    expect(context.jobId).toBe(job.toLowerCase());
    expect(context.idempotencyKey).toBe(job);
  } });
  try {
    await Promise.race([until(async () => Boolean(await terminal(job))), running.promise]);
    expect(await terminal(job)).toMatchObject({ kind: 'success' });
    expect(calls).toBe(1);
  } finally { running.stop.abort(); await running.promise; }
});

it('retries an actual handler exception before success with one invocation at a time', async () => {
  const shard = nextShard++, job = await publish(shard);
  const attempts: number[] = [];
  let active = 0;
  const running = run(shard, { 'demo.text': async (_payload, context) => {
    expect(++active).toBe(1);
    try {
      attempts.push(context.attemptNo);
      if (context.attemptNo === 1) throw new Error('synthetic handler failure');
    } finally { active--; }
  } });
  try {
    await until(async () => Boolean(await terminal(job)));
    expect(await terminal(job)).toMatchObject({ kind: 'success' });
    expect(attempts).toEqual([1, 2]);
    expect((await admin.query(`SELECT o.reason_code FROM pghelm.attempt a
      JOIN pghelm.attempt_outcome o USING(attempt_id) WHERE a.job_id=$1 ORDER BY attempt_no`, [job])).rows)
      .toEqual([{ reason_code: 'HANDLER_ERROR' }, { reason_code: null }]);
  } finally { running.stop.abort(); await running.promise; }
});

it.each(['exception', 'unknown'] as const)('bounds %s handler failures and unblocks the next job', async mode => {
  const shard = nextShard++, job = await publish(shard);
  let calls = 0;
  const registry: HandlerRegistry = mode === 'unknown' ? {} : { 'demo.text': async () => {
    calls++; throw new Error('synthetic failure with private payload');
  } };
  const running = run(shard, registry);
  try {
    await until(async () => Boolean(await terminal(job)));
    expect((await terminal(job)).kind).not.toBe('success');
    expect(calls).toBe(mode === 'unknown' ? 0 : 3);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job])).rows[0]?.n).toBe(3);
    const next = await publish(shard);
    registry['demo.text'] = async () => { calls++; };
    await until(async () => Boolean(await terminal(next)));
    expect(await terminal(next)).toMatchObject({ kind: 'success' });
  } finally { running.stop.abort(); await running.promise; }
});

it('runs independent shards in parallel and renews ownership throughout a slow handler', async () => {
  const shards = [nextShard++, nextShard++];
  const jobs = [await publish(shards[0]!), await publish(shards[1]!)];
  let started = 0;
  let finish!: () => void;
  const barrier = new Promise<void>(resolve => { finish = resolve; });
  const registry: HandlerRegistry = { 'demo.text': async () => { started++; await barrier; } };
  const runners = shards.map(shard => run(shard, registry, 5000));
  try {
    await until(async () => started === 2);
    const initial = (await admin.query('SELECT shard_id,renewed_at FROM pghelm.shard WHERE shard_id=ANY($1::int[]) ORDER BY shard_id', [shards])).rows;
    await delay(1800);
    const renewed = (await admin.query('SELECT shard_id,epoch::text,renewed_at FROM pghelm.shard WHERE shard_id=ANY($1::int[]) ORDER BY shard_id', [shards])).rows;
    for (let i = 0; i < 2; i++) {
      expect(renewed[i].epoch).toBe('1');
      expect(renewed[i].renewed_at.getTime()).toBeGreaterThan(initial[i].renewed_at.getTime());
    }
    finish();
    await until(async () => (await Promise.all(jobs.map(terminal))).every(Boolean));
  } finally {
    finish();
    for (const running of runners) running.stop.abort();
    await Promise.all(runners.map(running => running.promise));
  }
});

it('keeps two execution workers on one shard to one active handler and one accepted terminal', async () => {
  const shard = nextShard++, job = await publish(shard);
  const firstPool = createPool(workerUrl, { max: 2 });
  const contenderPool = createPool(workerUrl, { max: 1 });
  const pid = (await contenderPool.query('SELECT pg_backend_pid() pid')).rows[0]?.pid as number;
  let finish!: () => void, active = 0, maximum = 0;
  const barrier = new Promise<void>(resolve => { finish = resolve; });
  const attempts: string[] = [];
  const registry: HandlerRegistry = { 'demo.text': async (_payload, context) => {
    attempts.push(context.attemptId);
    maximum = Math.max(maximum, ++active);
    try { await barrier; } finally { active--; }
  } };
  const first = run(shard, registry, 10000, firstPool);
  let contender: ReturnType<typeof run> | undefined;
  try {
    await until(async () => active === 1);
    const owner = (await admin.query('SELECT owner,epoch,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0];
    contender = run(shard, registry, 10000, contenderPool);
    // This pool has only run SELECT pid before launch: COMMIT proves an actual acquisition transaction ran.
    await until(async () => (await admin.query("SELECT query='COMMIT' AS acquired FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.acquired === true);
    expect((await admin.query('SELECT owner,epoch,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]).toEqual(owner);
    expect(attempts).toEqual([owner.active_attempt_id]);
    expect(active).toBe(1);
    expect(maximum).toBe(1);
    expect((await admin.query('SELECT owner,attempt_id FROM pghelm.attempt WHERE job_id=$1', [job])).rows)
      .toEqual([{ owner: owner.owner, attempt_id: owner.active_attempt_id }]);
    finish();
    await until(async () => Boolean(await terminal(job)));
    first.stop.abort(); contender.stop.abort();
    await Promise.all([first.promise, contender.promise]);
    expect(attempts).toEqual([owner.active_attempt_id]);
    expect(maximum).toBe(1);
    expect((await admin.query('SELECT attempt_id FROM pghelm.terminal WHERE job_id=$1', [job])).rows)
      .toEqual([{ attempt_id: owner.active_attempt_id }]);
  } finally {
    finish(); first.stop.abort(); contender?.stop.abort();
    await Promise.allSettled([first.promise, ...(contender ? [contender.promise] : [])]);
    await firstPool.end(); await contenderPool.end();
  }
});

it('cancels on a real heartbeat lock timeout without recording a handler failure', async () => {
  const shard = nextShard++, job = await publish(shard);
  let started = false, aborted = false;
  const running = run(shard, { 'demo.text': async (_payload, context) => {
    started = true;
    try { await delay(60000, undefined, { signal: context.signal }); }
    finally { aborted = context.signal.aborted; }
  } }, 60000);
  const held = await admin.connect();
  try {
    await until(async () => started);
    await held.query('BEGIN');
    await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [shard]);
    await expect(running.promise).rejects.toMatchObject({ code: '55P03' });
    expect(aborted).toBe(true);
    expect(await terminal(job)).toBeUndefined();
    expect((await admin.query(`SELECT o.* FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
      WHERE a.job_id=$1`, [job])).rows).toHaveLength(0);
  } finally { await held.query('ROLLBACK'); held.release(); running.stop.abort(); await running.promise.catch(() => undefined); }
});

it.each(['success', 'failure', 'shutdown', 'backend death'] as const)('regression: handles %s when finalization crosses heartbeat deadlines', async mode => {
  const shard = nextShard++, job = await publish(shard);
  // Hold real finalization across two renewal deadlines, ending before lease expiry.
  await admin.query(`CREATE FUNCTION public.delay_outcome() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pghelm.attempt WHERE attempt_id=NEW.attempt_id
        AND job_id::text=TG_ARGV[0] AND attempt_no=1) THEN
        PERFORM pg_sleep(GREATEST(0, (SELECT extract(epoch FROM (expires_at-clock_timestamp()))-0.7
          FROM pghelm.shard WHERE shard_id=TG_ARGV[1]::integer)));
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER delay_outcome BEFORE INSERT ON pghelm.attempt_outcome
      FOR EACH ROW EXECUTE FUNCTION public.delay_outcome('${job}','${shard}')`);
  const stop = new AbortController();
  let calls = 0;
  const running = runExecutionWorker(worker, { databaseUrl: workerUrl, poolMax: 4, shardId: shard,
    ttlMs: 4500, renewMs: 1500, pollMs: 20, handlerTimeoutMs: 2000 }, { 'demo.text': async () => {
    calls++;
    if (mode === 'failure' && calls === 1) throw new Error('synthetic failure');
  } }, stop.signal, logger);
  void running.catch(() => undefined);
  try {
    await until(async () => (await admin.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event='PgSleep'
        AND (query LIKE 'SELECT pghelm.complete_attempt%' OR query LIKE 'SELECT pghelm.fail_attempt%')) waiting`)).rows[0]?.waiting);
    const original = (await admin.query(`SELECT renewed_at::text,extract(epoch FROM (expires_at-clock_timestamp())) remaining
      FROM pghelm.shard WHERE shard_id=$1`, [shard])).rows[0];
    expect(Number(original.remaining)).toBeGreaterThan(3.2);
    if (mode === 'shutdown' || mode === 'backend death') {
      await delay(1700); // The first heartbeat is now waiting for the delayed finalization.
      if (mode === 'shutdown') {
        stop.abort();
        await running;
        expect(await terminal(job)).toMatchObject({ kind: 'success' });
        expect((await admin.query('SELECT owner FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.owner).toBeNull();
      } else {
        await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE datname=current_database() AND wait_event='PgSleep' AND query LIKE 'SELECT pghelm.complete_attempt%'`);
        await expect(running).rejects.toMatchObject({ code: '57P01' });
        expect(await terminal(job)).toBeUndefined();
        expect((await admin.query(`SELECT 1 FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
          WHERE a.job_id=$1`, [job])).rowCount).toBe(0);
      }
      expect(calls).toBe(1);
      return;
    }
    await Promise.race([running, until(async () => Boolean(await terminal(job))
      && (await admin.query('SELECT renewed_at>$2 AS renewed FROM pghelm.shard WHERE shard_id=$1',
        [shard, original.renewed_at])).rows[0]?.renewed)]);
    expect(await terminal(job)).toMatchObject({ kind: 'success' });
    expect(calls).toBe(mode === 'success' ? 1 : 2);
    expect((await admin.query('SELECT epoch::text FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.epoch).toBe('1');
    expect((await admin.query(`SELECT o.kind FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
      WHERE a.job_id=$1 ORDER BY a.attempt_no`, [job])).rows)
      .toEqual(mode === 'success' ? [{ kind: 'success' }] : [{ kind: 'failure' }, { kind: 'success' }]);
    stop.abort();
    await running;
  } finally {
    stop.abort(); await running.catch(() => undefined);
    await admin.query('DROP TRIGGER delay_outcome ON pghelm.attempt_outcome; DROP FUNCTION public.delay_outcome()');
  }
});

it('preserves one epoch across a sustained fast-handler backlog for at least five lease lifetimes', async () => {
  const shard = nextShard++, first = await publish(shard);
  await admin.query(`SELECT pgque.send($1,'pghelm.job', (j.envelope || jsonb_build_object('jobId',g.id,'idempotencyKey',g.id))::text)
    FROM pghelm.job j CROSS JOIN (SELECT gen_random_uuid()::text id FROM generate_series(1,499)) g
    WHERE j.job_id=$2`, [source.queue, first]);
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
  expect(await dispatchOnce(admin, source)).toMatchObject({ accepted: 499 });
  // Controlled SQL latency ensures even a fast host stays busy across many heartbeat deadlines.
  // This is a scheduling regression, not a throughput benchmark.
  await admin.query(`CREATE FUNCTION public.backlog_delay() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(0.008); RETURN NEW; END $$;
    CREATE TRIGGER backlog_delay BEFORE INSERT ON pghelm.attempt_outcome
      FOR EACH ROW EXECUTE FUNCTION public.backlog_delay()`);
  const stop = new AbortController();
  const seen = new Set<string>();
  const running = runExecutionWorker(worker, { databaseUrl: workerUrl, poolMax: 4, shardId: shard,
    ttlMs: 600, renewMs: 200, pollMs: 20, handlerTimeoutMs: 2000 }, { 'demo.text': async (_payload, context) => {
    expect(context.attemptNo).toBe(1);
    expect(seen.has(context.jobId)).toBe(false);
    seen.add(context.jobId);
  } }, stop.signal, logger);
  void running.catch(() => undefined);
  try {
    await Promise.race([running, until(async () => (await admin.query(
      'SELECT count(*)::int n FROM pghelm.terminal WHERE shard_id=$1', [shard])).rows[0]?.n === 500, 30000)]);
    expect((await admin.query('SELECT epoch::text FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.epoch).toBe('1');
    stop.abort(); await running;
    expect(seen.size).toBe(500);
    expect((await admin.query('SELECT owner,epoch::text,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0])
      .toEqual({ owner: null, epoch: '2', active_attempt_id: null }); // Release revokes epoch 1.
    const history = (await admin.query(`SELECT count(*)::int n,
      bool_and(a.epoch=1 AND a.attempt_no=1 AND o.kind='success' AND t.kind='success') valid,
      extract(epoch FROM (max(t.accepted_at)-min(a.started_at))) seconds
      FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
      JOIN pghelm.terminal t USING(attempt_id) WHERE a.shard_id=$1`, [shard])).rows[0];
    expect(history).toMatchObject({ n: 500, valid: true });
    expect(Number(history.seconds)).toBeGreaterThanOrEqual(3);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE shard_id=$1', [shard])).rows[0]?.n).toBe(500);
    expect((await admin.query('SELECT kind FROM pghelm.coordination_event WHERE shard_id=$1 ORDER BY event_id', [shard])).rows)
      .toEqual([{ kind: 'acquired' }, { kind: 'released' }]);
  } finally {
    stop.abort(); await running.catch(() => undefined);
    await admin.query('DROP TRIGGER backlog_delay ON pghelm.attempt_outcome; DROP FUNCTION public.backlog_delay()');
  }
}, 60000);

it.each(['success', 'failure'] as const)('regression: %s finalization stops after an earlier heartbeat fails', async mode => {
  const shard = nextShard++, job = await publish(shard);
  let started = false, finish!: () => void;
  const barrier = new Promise<void>(resolve => { finish = resolve; });
  const stop = new AbortController();
  const running = runExecutionWorker(worker, { databaseUrl: workerUrl, poolMax: 4, shardId: shard,
    ttlMs: 5000, renewMs: 100, pollMs: 20, handlerTimeoutMs: 6000 }, { 'demo.text': async () => {
    started = true; await barrier;
    if (mode === 'failure') throw new Error('synthetic failure');
  } }, stop.signal, logger);
  void running.catch(() => undefined);
  const held = await admin.connect();
  const renewalWaiting = async () => (await admin.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
    WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT pghelm.renew_lease%') AS waiting`)).rows[0]?.waiting as boolean;
  try {
    await until(async () => started);
    await held.query('BEGIN');
    await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [shard]);
    await until(renewalWaiting);
    await delay(300);
    finish();
    await until(async () => !(await renewalWaiting()));
    await held.query('COMMIT');
    await expect(running).rejects.toMatchObject({ code: '55P03' });
    expect(await terminal(job)).toBeUndefined();
    expect((await admin.query(`SELECT o.* FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
      WHERE a.job_id=$1`, [job])).rows).toHaveLength(0);
  } finally { finish(); stop.abort(); await held.query('ROLLBACK'); held.release(); await running.catch(() => undefined); }
});

it('records cooperative handler timeouts and eventually exhausts the retry budget', async () => {
  const shard = nextShard++, job = await publish(shard);
  let aborted = 0;
  const running = run(shard, { 'demo.text': async (_payload, context) => {
    try { await delay(60000, undefined, { signal: context.signal }); }
    finally { if (context.signal.aborted) aborted++; }
  } }, 50);
  try {
    await until(async () => Boolean(await terminal(job)));
    expect(aborted).toBe(3);
    expect((await admin.query(`SELECT DISTINCT o.reason_code FROM pghelm.attempt a
      JOIN pghelm.attempt_outcome o USING(attempt_id) WHERE a.job_id=$1`, [job])).rows)
      .toEqual([{ reason_code: 'HANDLER_TIMEOUT' }]);
  } finally { running.stop.abort(); await running.promise; }
});

it('bounds shutdown for an uncooperative handler and leaves its intent for expiry recovery', async () => {
  const shard = nextShard++, job = await publish(shard);
  let started = false;
  const running = run(shard, { 'demo.text': async () => { started = true; await new Promise<void>(() => undefined); } });
  await until(async () => started);
  const stoppedAt = performance.now();
  running.stop.abort();
  await running.promise;
  expect(performance.now() - stoppedAt).toBeLessThan(2000);
  const state = (await admin.query('SELECT owner,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0];
  expect(state.owner).not.toBeNull();
  expect(state.active_attempt_id).not.toBeNull();
  expect(await terminal(job)).toBeUndefined();
});

it.each(['success', 'rejection'] as const)('shutdown-drain: preserves a handler %s settled after cancellation', async outcome => {
  const shard = nextShard++, job = await publish(shard);
  let started = false, settled = false;
  const running = run(shard, { 'demo.text': async (_payload, context) => {
    started = true;
    await new Promise<void>(resolve => context.signal.addEventListener('abort', () => resolve(), { once: true }));
    await delay(25);
    settled = true;
    if (outcome === 'rejection') context.signal.throwIfAborted();
    await admin.query('INSERT INTO public.execution_effect VALUES($1,$2) ON CONFLICT DO NOTHING',
      [context.idempotencyScope, context.idempotencyKey]);
  } });
  try {
    await until(async () => started);
    running.stop.abort();
    await running.promise;
    expect(settled).toBe(true);
    expect((await admin.query('SELECT 1 FROM public.execution_effect WHERE scope=$1 AND key=$2', [source.generation, job])).rowCount)
      .toBe(outcome === 'success' ? 1 : 0);
    const state = (await admin.query('SELECT owner,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0];
    if (outcome === 'rejection') {
      expect(await terminal(job)).toBeUndefined();
      expect(state.owner).not.toBeNull();
      expect(state.active_attempt_id).not.toBeNull();
      expect((await admin.query(`SELECT o.* FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
        WHERE a.job_id=$1`, [job])).rows).toHaveLength(0);
    } else {
      expect(await terminal(job)).toMatchObject({ kind: 'success' });
      expect(state).toEqual({ owner: null, active_attempt_id: null });
      const next = await publish(shard);
      const seen: string[] = [];
      const replacement = run(shard, { 'demo.text': async (_payload, context) => { seen.push(context.jobId); } });
      try {
        await until(async () => Boolean(await terminal(next)));
        expect(seen).toEqual([next]);
        expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job])).rows[0]?.n).toBe(1);
      } finally { replacement.stop.abort(); await replacement.promise; }
    }
  } finally { running.stop.abort(); await running.promise.catch(() => undefined); }
});

it.each(['start', 'completion', 'failure'] as const)('reconciles a real lost %s COMMIT reply without duplicating authorized attempts', async mode => {
  const shard = nextShard++, job = await publish(shard);
  const url = new URL(workerUrl);
  const proxy = await createCommitResponseLossProxy({ host: url.hostname, port: Number(url.port) });
  url.hostname = '127.0.0.1'; url.port = String(proxy.port);
  const interruptedPool = createPool(url.toString(), { max: 1 });
  let connections = 0, loseCompletion = false, calls = 0;
  // Only the chosen transaction uses the real TCP proxy; all SQL still runs in PostgreSQL.
  const database = new Proxy(worker, { get(target, property) {
    if (property === 'connect') return async () => {
      connections++;
      if ((mode === 'start' && connections === 2) || loseCompletion) {
        loseCompletion = false;
        return interruptedPool.connect();
      }
      return target.connect();
    };
    const value: unknown = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const running = run(shard, { 'demo.text': async () => {
    calls++;
    if (mode === 'completion' || (mode === 'failure' && calls === 1)) loseCompletion = true;
    if (mode === 'failure' && calls === 1) throw new Error('synthetic failure before lost reply');
  } }, 2000, database);
  try {
    await proxy.commitObserved;
    await until(async () => Boolean(await terminal(job)));
    const expected = mode === 'failure' ? 2 : 1;
    expect(calls).toBe(expected);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job])).rows[0]?.n).toBe(expected);
  } finally {
    running.stop.abort(); await running.promise;
    await interruptedPool.end(); await proxy.close();
  }
});

it.each([
  { stage: 'start', denyInspection: false },
  { stage: 'start', denyInspection: true },
  { stage: 'completion', denyInspection: true },
])('preserves $stage backend death before COMMIT when inspection is denied=$denyInspection', async ({ stage, denyInspection }) => {
  const shard = nextShard++, job = await publish(shard);
  let injected = false, calls = 0;
  const database = new Proxy(worker, { get(target, property) {
    if (property === 'connect') return async () => {
      const client = await target.connect();
      return new Proxy(client, { get(connection, key) {
        if (key === 'query') return async (sql: string, values?: unknown[]) => {
          const result = await connection.query(sql, values);
          if (!injected && sql.includes(stage === 'start' ? 'pghelm.start_attempt' : 'pghelm.complete_attempt')) {
            injected = true;
            const pid = (await connection.query('SELECT pg_backend_pid() pid')).rows[0]?.pid as number;
            const killed = once(connection, 'error');
            await admin.query('SELECT pg_terminate_backend($1)', [pid]);
            await killed;
            if (denyInspection) await admin.query('REVOKE SELECT ON pghelm.attempt FROM pghelm_worker');
          }
          return result;
        };
        const value: unknown = Reflect.get(connection, key, connection);
        return typeof value === 'function' ? value.bind(connection) : value;
      } });
    };
    const value: unknown = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const running = run(shard, { 'demo.text': async () => { calls++; } }, 2000, database);
  try {
    await expect(running.promise).rejects.toMatchObject({ code: '57P01' });
    expect(injected).toBe(true);
    expect(calls).toBe(stage === 'start' ? 0 : 1);
    expect(await terminal(job)).toBeUndefined();
    expect((await admin.query('SELECT 1 FROM pghelm.attempt WHERE job_id=$1', [job])).rowCount).toBe(stage === 'start' ? 0 : 1);
  } finally { await admin.query('GRANT SELECT ON pghelm.attempt TO pghelm_worker'); }
});

it('stops on an uncooperative handler timeout without accepting a failure or launching another attempt', async () => {
  const shard = nextShard++, job = await publish(shard);
  let calls = 0;
  const running = run(shard, { 'demo.text': async () => { calls++; await new Promise<void>(() => undefined); } }, 30);
  await expect(running.promise).rejects.toThrow('HANDLER_DID_NOT_STOP');
  expect(calls).toBe(1);
  expect(await terminal(job)).toBeUndefined();
  expect((await admin.query(`SELECT o.* FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
    WHERE a.job_id=$1`, [job])).rows).toHaveLength(0);
});

function child(shard: number, crashWindow: 'before' | 'after' | 'none') {
  const processChild = spawn(process.execPath, [resolve(root, 'tests/helpers/execution-child.mjs')], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    env: { ...process.env, WORKER_DATABASE_URL: workerUrl, EFFECT_DATABASE_URL: container!.getConnectionUri(),
      TEST_SHARD: String(shard), CRASH_WINDOW: crashWindow },
  });
  const events: string[] = [];
  let stderr = '';
  processChild.stderr!.on('data', chunk => { stderr += String(chunk); });
  processChild.on('message', message => { events.push((message as { event: string }).event); });
  const exited = new Promise<number | null>((resolveExit, reject) => {
    processChild.once('error', reject); processChild.once('exit', code => resolveExit(code));
  });
  return { events, stderr: () => stderr, async stop(force = false) {
    if (processChild.exitCode === null && processChild.signalCode === null) {
      if (force) processChild.kill('SIGKILL'); else processChild.send('stop');
    }
    return exited;
  } };
}

it.each([
  { name: 'before effect', windows: ['before'] as const },
  { name: 'after effect', windows: ['after'] as const },
  { name: 'repeated before/after effects', windows: ['before', 'after'] as const },
])('recovers killed processes $name using stable idempotency', async ({ windows }) => {
  const shard = nextShard++, job = await publish(shard);
  const crashed: ReturnType<typeof child>[] = [];
  let replacement: ReturnType<typeof child> | undefined;
  try {
    const effects = async () => (await admin.query('SELECT count(*)::int n FROM public.execution_effect WHERE key=$1', [job])).rows[0]?.n;
    for (const crashWindow of windows) {
      const current = child(shard, crashWindow);
      crashed.push(current);
      await until(async () => current.events.includes(`${crashWindow}_effect`));
      expect(await terminal(job)).toBeUndefined();
      await current.stop(true);
      expect(await effects()).toBe(crashWindow === 'before' ? 0 : 1);
    }
    replacement = child(shard, 'none');
    await until(async () => Boolean(await terminal(job)));
    expect(await terminal(job)).toMatchObject({ kind: 'success' });
    expect(await effects()).toBe(1);
    expect((await admin.query(`SELECT a.attempt_no,o.kind FROM pghelm.attempt a
      JOIN pghelm.attempt_outcome o USING(attempt_id) WHERE a.job_id=$1 ORDER BY attempt_no`, [job])).rows)
      .toEqual([...windows.map((_window, index) => ({ attempt_no: index + 1, kind: 'abandoned' })),
        { attempt_no: windows.length + 1, kind: 'success' }]);
    expect(await replacement.stop()).toBe(0);
    expect(replacement.stderr()).toBe('');
  } finally { for (const current of crashed) await current.stop(true); await replacement?.stop(true); }
});

it('terminalizes three crashed starts without a fourth handler invocation and processes the next job', async () => {
  const shard = nextShard++, job = await publish(shard);
  const crashed: ReturnType<typeof child>[] = [];
  let replacement: ReturnType<typeof child> | undefined;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = child(shard, 'before');
      crashed.push(current);
      await until(async () => current.events.includes('before_effect'));
      expect(current.events).toEqual(['before_effect']);
      await current.stop(true);
    }
    const next = await publish(shard);
    replacement = child(shard, 'none');
    await until(async () => Boolean(await terminal(next)));
    expect(await terminal(job)).toMatchObject({ kind: 'failure', outcome_kind: 'abandoned', reason_code: 'LEASE_EXPIRED' });
    expect(await terminal(next)).toMatchObject({ kind: 'success' });
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job])).rows[0]?.n).toBe(3);
    expect((await admin.query('SELECT key FROM public.execution_effect WHERE key=ANY($1::text[])', [[job, next]])).rows)
      .toEqual([{ key: next }]);
    expect(await replacement.stop()).toBe(0);
    expect(replacement.events).toEqual(['after_effect']);
    expect(replacement.stderr()).toBe('');
  } finally { for (const current of crashed) await current.stop(true); await replacement?.stop(true); }
});
