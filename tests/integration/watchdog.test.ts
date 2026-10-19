import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pino } from 'pino';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionSource, dispatchOnce } from '../../src/dispatcher.js';
import { acquireLease, startAttempt, completeAttempt, failAttempt } from '../../src/leases.js';
import { runWatchdog, watchdogPass } from '../../src/watchdog.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

const root = resolve(import.meta.dirname, '../..');
const source = { queue: 'watchdog_runtime', consumer: 'dispatch', generation: randomUUID(),
  shardCount: 32, maxBatchEvents: 500, pollMs: 100 };
let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>, worker: ReturnType<typeof createPool>, watchdog: ReturnType<typeof createPool>;
let workerUrl: string, watchdogUrl: string;
let nextShard = 0;
const samples: Record<string, unknown>[] = [];

beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri(), { max: 6 });
  await migrate(admin); await provisionSource(admin, source);
  await admin.query(await readFile(resolve(root, 'infra/worker-role.sql'), 'utf8'));
  await admin.query(await readFile(resolve(root, 'infra/watchdog-role.sql'), 'utf8'));
  await admin.query(`CREATE ROLE watchdog_runtime LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_watchdog TO watchdog_runtime;
    CREATE ROLE worker_runtime LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_worker TO worker_runtime;
    CREATE TABLE public.execution_effect(scope text,key text,PRIMARY KEY(scope,key))`);
  const url = new URL(container.getConnectionUri());
  url.username = 'worker_runtime'; url.password = 'synthetic_only'; workerUrl = url.toString();
  url.username = 'watchdog_runtime'; watchdogUrl = url.toString();
  worker = createPool(workerUrl, { max: 2 }); watchdog = createPool(watchdogUrl, { max: 2 });
});
afterAll(async () => {
  if (samples.length) {
    await mkdir(resolve(root, 'test-results'), { recursive: true });
    await writeFile(resolve(root, 'test-results/slice-5-recovery-samples.json'), JSON.stringify({
      command: 'pnpm exec vitest run tests/integration/watchdog.test.ts', node: process.version,
      postgresImage: 'postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826',
      pgqueCommit: 'dff3a906276068ad2433312bbc7c95a577deff53',
      workerTtlMs: 1000, workerRenewMs: 200, watchdogPollMs: 25, watchdogPageSize: 32,
      failureModel: 'synthetic local worker process termination; PostgreSQL stays available; standby worker available',
      samples,
    }, null, 2));
  }
  await watchdog?.end(); await worker?.end(); await admin?.end(); await container?.stop();
});
async function until(check: () => Promise<boolean>, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (await check()) return; await delay(15); }
  throw new Error('Watchdog observation deadline exceeded');
}
function config(pageSize = 32) { return { databaseUrl: watchdogUrl, poolMax: 2, pageSize, pollMs: 25 }; }
async function publish(shard: number) {
  let groupingKey = '';
  for (let n = 0; ; n++) {
    groupingKey = `watchdog-${shard}-${n}`;
    if (createHash('sha256').update(groupingKey).digest().readUInt32BE(0) % source.shardCount === shard) break;
  }
  const jobId = randomUUID();
  await admin.query("SELECT pgque.send($1,'pghelm.job',$2)", [source.queue, JSON.stringify({ jobId,
    jobType: 'demo.text', schemaVersion: 1, idempotencyScope: source.generation, idempotencyKey: jobId,
    groupingKey, createdAt: '2026-10-19T00:00:00.000Z', payload: { text: 'watchdog synthetic fixture' } })]);
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
  expect(await dispatchOnce(admin, source)).toMatchObject({ accepted: 1 });
  return jobId;
}
async function abandonedFixture(shard: number) {
  const job = await publish(shard);
  const lease = await acquireLease(worker, shard, randomUUID(), 250);
  if (lease.status === 'unavailable') throw new Error('Fixture shard busy');
  const attempt = randomUUID(); await startAttempt(worker, lease, attempt);
  await until(async () => (await admin.query('SELECT expires_at<=clock_timestamp() expired FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.expired);
  return { job, lease, attempt };
}
function child(role: 'watchdog' | 'worker', shard = 0, crashWindow = 'none') {
  const env: NodeJS.ProcessEnv = { ...process.env, WATCHDOG_DATABASE_URL: watchdogUrl,
    WATCHDOG_PAGE_SIZE: '32', WATCHDOG_POLL_MS: '25', WATCHDOG_POOL_MAX: '2',
    WORKER_DATABASE_URL: workerUrl, EFFECT_DATABASE_URL: container!.getConnectionUri(),
    TEST_SHARD: String(shard), CRASH_WINDOW: crashWindow };
  delete env.DATABASE_URL;
  const processChild = spawn(process.execPath, [resolve(root, `tests/helpers/${role === 'watchdog' ? 'watchdog' : 'execution'}-child.mjs`)],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const events: string[] = []; let output = '', stderr = '';
  processChild.on('message', (message: { event: string }) => events.push(message.event));
  processChild.stdout!.on('data', data => { output += String(data); });
  processChild.stderr!.on('data', data => { stderr += String(data); });
  const exit = new Promise<number | null>((resolveExit, reject) => {
    processChild.once('error', reject); processChild.once('exit', resolveExit);
  });
  return { process: processChild, events, exit, output: () => output, stderr: () => stderr,
    async go() { await until(async () => events.includes('ready')); processChild.send('go'); },
    async stop(force = false) {
      if (processChild.exitCode === null && processChild.signalCode === null) {
        if (force) processChild.kill('SIGKILL'); else processChild.send('stop');
      }
      return exit;
    } };
}

it('skips a locked shard, bounds pages, and revisits it after cursor wrap', async () => {
  const first = nextShard++, second = nextShard++;
  await abandonedFixture(first); await abandonedFixture(second);
  const held = await admin.connect();
  try {
    await held.query('BEGIN');
    await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [first]);
    const page = await watchdogPass(watchdog, config(2));
    expect(page).toMatchObject({ scanned: 2, busy: 1, recovered: 1, abandoned: 1, nextCursor: second });
    expect(page.observedShards).toBe(1);
    expect(watchdog.totalCount).toBeLessThanOrEqual(2);
    await held.query('COMMIT');
    let cursor = page.nextCursor;
    do { const next = await watchdogPass(watchdog, config(2), cursor); expect(next.scanned).toBeLessThanOrEqual(2); cursor = next.nextCursor; } while (cursor !== -1);
    expect(await watchdogPass(watchdog, config(2))).toMatchObject({ recovered: 1, abandoned: 1 });
    expect(await watchdogPass(watchdog, config(2))).toMatchObject({ recovered: 0, abandoned: 0 });
  } finally { await held.query('ROLLBACK'); held.release(); }
});

it('does not scan or mutate on an already-canceled page', async () => {
  const shard = nextShard++; await abandonedFixture(shard);
  const stop = new AbortController(); stop.abort();
  expect(await watchdogPass(watchdog, config(1), shard - 1, stop.signal))
    .toMatchObject({ nextCursor: shard - 1, scanned: 0, recovered: 0 });
  expect((await admin.query('SELECT owner FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.owner).not.toBeNull();
});

it('reports exhausted heads and due retries without executing or terminalizing them', async () => {
  const exhausted = nextShard++, retry = nextShard++;
  const first = await abandonedFixture(exhausted);
  await watchdogPass(watchdog, config(1), exhausted - 1);
  for (let n = 0; n < 2; n++) {
    const lease = await acquireLease(worker, exhausted, randomUUID(), 250);
    if (lease.status === 'unavailable') throw new Error('Unexpected fixture contention');
    await startAttempt(worker, lease, randomUUID());
    await until(async () => (await admin.query('SELECT expires_at<=clock_timestamp() expired FROM pghelm.shard WHERE shard_id=$1', [exhausted])).rows[0]?.expired);
    await watchdogPass(watchdog, config(1), exhausted - 1);
  }
  const second = await publish(retry);
  const lease = await acquireLease(worker, retry, randomUUID(), 250);
  if (lease.status === 'unavailable') throw new Error('Unexpected fixture contention');
  const attempt = randomUUID(); await startAttempt(worker, lease, attempt);
  await failAttempt(worker, lease, attempt, 'HANDLER_ERROR');
  await until(async () => (await admin.query('SELECT next_attempt_at<=clock_timestamp() due FROM pghelm.shard WHERE shard_id=$1', [retry])).rows[0]?.due);
  const page = await watchdogPass(watchdog, config(2), exhausted - 1);
  expect(page).toMatchObject({ scanned: 2, pendingHeads: 2, unownedPendingHeads: 2, dueRetries: 1, exhaustedHeads: 1 });
  expect(page.oldestPendingAgeMs).toBeGreaterThan(0);
  expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=ANY($1::uuid[])', [[first.job, second]])).rows[0]?.n).toBe(4);
  expect((await admin.query('SELECT 1 FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [[first.job, second]])).rowCount).toBe(0);
});

it('two actual watchdog processes recover one expired attempt once without any executor', async () => {
  const shard = nextShard++, original = await abandonedFixture(shard);
  const a = child('watchdog'), b = child('watchdog');
  try {
    await Promise.all([a.go(), b.go()]);
    await until(async () => [a, b].every(c => c.output().includes('Watchdog page observed')));
    await until(async () => (await admin.query('SELECT owner FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.owner === null);
    expect(await a.stop()).toBe(0); expect(await b.stop()).toBe(0);
    expect(a.stderr() + b.stderr()).toBe('');
    expect((await admin.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [original.attempt])).rows)
      .toEqual([{ kind: 'abandoned' }]);
    expect((await admin.query("SELECT epoch::text FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shard])).rows)
      .toEqual([{ epoch: '2' }]);
    expect((await admin.query('SELECT current_job_id,attempt_count FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0])
      .toEqual({ current_job_id: original.job, attempt_count: 1 });
    expect((await admin.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [original.job])).rowCount).toBe(0);
    await expect(completeAttempt(worker, original.lease, original.attempt)).rejects.toThrow('LEASE_NOT_CURRENT');
  } finally { await a.stop(true); await b.stop(true); }
});

it.each(['missing expiry grant', 'missing read', 'payload column', 'worker function', 'admin'] as const)('rejects %s before recovery', async mode => {
  const shard = nextShard++; await abandonedFixture(shard);
  const changes = {
    'missing read': ['REVOKE SELECT(staged_at) ON pghelm.job FROM pghelm_watchdog', 'GRANT SELECT(staged_at) ON pghelm.job TO pghelm_watchdog'],
    'missing expiry grant': ['REVOKE EXECUTE ON FUNCTION pghelm.expire_shard(integer) FROM pghelm_watchdog', 'GRANT EXECUTE ON FUNCTION pghelm.expire_shard(integer) TO pghelm_watchdog'],
    'payload column': ['GRANT SELECT(envelope) ON pghelm.job TO watchdog_runtime', 'REVOKE SELECT(envelope) ON pghelm.job FROM watchdog_runtime'],
    'worker function': ['GRANT EXECUTE ON FUNCTION pghelm.acquire_lease(integer,uuid,integer) TO watchdog_runtime', 'REVOKE EXECUTE ON FUNCTION pghelm.acquire_lease(integer,uuid,integer) FROM watchdog_runtime'],
    admin: [],
  };
  const mutation = changes[mode];
  if (mutation[0]) await admin.query(mutation[0]);
  const env: NodeJS.ProcessEnv = { ...process.env, WATCHDOG_DATABASE_URL: mode === 'admin' ? container!.getConnectionUri() : watchdogUrl };
  delete env.DATABASE_URL;
  try {
    await expect(promisify(execFile)(process.execPath, ['dist/cli.js', 'watchdog'], { cwd: root, env, windowsHide: true, timeout: 10000 }))
      .rejects.toMatchObject({ code: 1, stdout: expect.stringContaining(mode.startsWith('missing') ? 'WATCHDOG_PRIVILEGES_MISSING' : 'WATCHDOG_PRIVILEGES_TOO_BROAD') });
    expect((await admin.query('SELECT epoch::text FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.epoch).toBe('1');
  } finally { if (mutation[1]) await admin.query(mutation[1]); }
});

it('retains the last processed cursor when canceled between shard transactions', async () => {
  const first = nextShard++, second = nextShard++;
  await abandonedFixture(first); await abandonedFixture(second);
  const stop = new AbortController(); let recovered = false;
  const database = new Proxy(watchdog, { get(target, property) {
    if (property === 'connect') return async () => {
      const client = await target.connect();
      return new Proxy(client, { get(connection, key) {
        if (key === 'query') return async (sql: string, values?: unknown[]) => {
          const result = await connection.query(sql, values);
          if (sql.includes('SELECT pghelm.expire_shard') && values?.[0] === first) recovered = true;
          if (sql === 'COMMIT' && recovered) stop.abort();
          return result;
        };
        const value: unknown = Reflect.get(connection, key, connection);
        return typeof value === 'function' ? value.bind(connection) : value;
      } });
    };
    const value: unknown = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  expect(await watchdogPass(database, config(2), first - 1, stop.signal))
    .toMatchObject({ scanned: 1, nextCursor: first, recovered: 1 });
  expect((await admin.query('SELECT owner FROM pghelm.shard WHERE shard_id=$1', [second])).rows[0]?.owner).not.toBeNull();
  expect(await watchdogPass(watchdog, config(1), first)).toMatchObject({ recovered: 1, nextCursor: second });
});

it('rescans a partially committed page after losing a later COMMIT response', async () => {
  const first = nextShard++, second = nextShard++, third = nextShard++;
  for (const shard of [first, second, third]) await abandonedFixture(shard);
  const url = new URL(watchdogUrl);
  const proxy = await createCommitResponseLossProxy({ host: url.hostname, port: Number(url.port) });
  url.hostname = '127.0.0.1'; url.port = String(proxy.port);
  const interrupted = createPool(url.toString(), { max: 1 });
  let routeNext = false, injected = false;
  const database = new Proxy(watchdog, { get(target, property) {
    if (property === 'connect') return async () => {
      if (routeNext) { routeNext = false; return interrupted.connect(); }
      const client = await target.connect();
      return new Proxy(client, { get(connection, key) {
        if (key === 'query') return async (sql: string, values?: unknown[]) => {
          const result = await connection.query(sql, values);
          if (!injected && sql.includes('SELECT pghelm.expire_shard') && values?.[0] === first) {
            injected = true; routeNext = true;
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
  const logs: Record<string, unknown>[] = [];
  const stop = new AbortController();
  const running = runWatchdog(database, config(), stop.signal, pino({}, { write(line) { logs.push(JSON.parse(line)); } }));
  try {
    await proxy.commitObserved;
    await until(async () => (await admin.query("SELECT count(*)::int n FROM pghelm.coordination_event WHERE shard_id=ANY($1) AND kind='expired'", [[first, second, third]])).rows[0]?.n === 3);
    await until(async () => logs.some(row => row.msg === 'Watchdog page observed'));
    expect(logs).toContainEqual(expect.objectContaining({ msg: 'Watchdog operation failed', stage: 'page', outcome: 'unknown_or_partial', transient: true }));
    expect(logs.filter(row => row.msg === 'Watchdog operation failed').every(row => row.recovered === undefined)).toBe(true);
    expect((await admin.query('SELECT shard_id,epoch::text,owner FROM pghelm.shard WHERE shard_id=ANY($1) ORDER BY shard_id', [[first, second, third]])).rows)
      .toEqual([first, second, third].map(shard_id => ({ shard_id, epoch: '2', owner: null })));
    expect((await admin.query("SELECT count(*)::int n FROM pghelm.attempt_outcome o JOIN pghelm.attempt a USING(attempt_id) WHERE a.shard_id=ANY($1) AND o.kind='abandoned'", [[first, second, third]])).rows[0]?.n).toBe(3);
  } finally { stop.abort(); await running; await interrupted.end(); await proxy.close(); }
});

it.each([
  { crashWindow: 'before', watchdogFirst: false },
  { crashWindow: 'after', watchdogFirst: false },
  { crashWindow: 'before', watchdogFirst: false },
  { crashWindow: 'after', watchdogFirst: true },
])('recovers a killed worker $crashWindow effect, watchdog first=$watchdogFirst, and records database timing', async ({ crashWindow, watchdogFirst }) => {
  const shard = nextShard++, job = await publish(shard);
  const first = child('worker', shard, crashWindow);
  const a = child('watchdog'), b = child('watchdog');
  let standby: ReturnType<typeof child> | undefined;
  try {
    await until(async () => first.events.includes(`${crashWindow}_effect`));
    const old = (await admin.query('SELECT owner,epoch::text,active_attempt_id FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0];
    if (!watchdogFirst) standby = child('worker', shard);
    await Promise.all([a.go(), b.go()]);
    await until(async () => [a, b].every(c => c.output().includes('Watchdog page observed')));
    const held = await admin.connect();
    let expiry: string;
    try {
      await held.query('BEGIN');
      await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [shard]);
      await first.stop(true);
      const frozen = (await held.query('SELECT owner,expires_at::text FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0];
      expect(frozen.owner).toBe(old.owner); expiry = frozen.expires_at;
      await held.query('COMMIT');
    } finally { await held.query('ROLLBACK'); held.release(); }
    expect(expiry).not.toBeNull();
    if (watchdogFirst) {
      await until(async () => (await admin.query("SELECT 1 FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shard])).rowCount === 1);
      standby = child('worker', shard);
    }
    await until(async () => (await admin.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job])).rowCount === 1);
    expect(await standby!.stop()).toBe(0); expect(await a.stop()).toBe(0); expect(await b.stop()).toBe(0);
    expect((await admin.query('SELECT 1 FROM public.execution_effect WHERE scope=$1 AND key=$2', [source.generation, job])).rowCount).toBe(1);
    expect((await admin.query(`SELECT a.attempt_no,o.kind FROM pghelm.attempt a JOIN pghelm.attempt_outcome o USING(attempt_id)
      WHERE a.job_id=$1 ORDER BY a.attempt_no`, [job])).rows).toEqual([{ attempt_no: 1, kind: 'abandoned' }, { attempt_no: 2, kind: 'success' }]);
    await expect(completeAttempt(worker, { shardId: shard, owner: old.owner, epoch: old.epoch }, old.active_attempt_id)).rejects.toThrow('LEASE_NOT_CURRENT');
    const timing = (await admin.query(`SELECT c.kind winner,c.epoch::text,c.occurred_at::text acquired_at,t.accepted_at::text,
      e.occurred_at::text watchdog_at,
      extract(epoch FROM(c.occurred_at-$2::timestamptz))*1000 AS reassignment_ms,
      extract(epoch FROM(t.accepted_at-$2::timestamptz))*1000 AS completion_ms,
      extract(epoch FROM(e.occurred_at-$2::timestamptz))*1000 AS watchdog_ms
      FROM pghelm.coordination_event c JOIN pghelm.terminal t ON t.shard_id=c.shard_id
      LEFT JOIN pghelm.coordination_event e ON e.shard_id=c.shard_id AND e.kind='expired'
      WHERE c.shard_id=$1 AND c.kind IN('acquired','taken_over') AND c.epoch>1`, [shard, expiry])).rows[0];
    expect(Number(timing.reassignment_ms)).toBeGreaterThanOrEqual(0);
    expect(Number(timing.completion_ms)).toBeGreaterThanOrEqual(Number(timing.reassignment_ms));
    if (watchdogFirst) {
      expect(timing).toMatchObject({ winner: 'acquired', epoch: '3' });
      expect(timing.watchdog_at).not.toBeNull();
      expect(Number(timing.watchdog_ms)).toBeGreaterThanOrEqual(0);
      expect(Number(timing.reassignment_ms)).toBeGreaterThanOrEqual(Number(timing.watchdog_ms));
    }
    samples.push({ shard, job, crashWindow, watchdogFirst, originalEpoch: old.epoch, expiresAt: expiry, ...timing });
  } finally { await first.stop(true); await standby?.stop(true); await a.stop(true); await b.stop(true); }
});
