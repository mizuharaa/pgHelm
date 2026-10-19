import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';
import { acquireLease, startAttempt, completeAttempt, failAttempt, releaseLease, requireWorkerPrivileges, type Lease } from '../../src/leases.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

const config = { queue: 'execution_sql', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 64, maxBatchEvents: 500, pollMs: 100 };
let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
let nextShard = 0;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 6 });
  await migrate(pool);
  await provisionSource(pool, config);
});
afterAll(async () => { await pool?.end(); await container?.stop(); });

async function publish(shardId: number) {
  let groupingKey = '';
  for (let index = 0; ; index++) {
    groupingKey = `execution-${shardId}-${index}`;
    if (createHash('sha256').update(groupingKey).digest().readUInt32BE(0) % 64 === shardId) break;
  }
  const jobId = randomUUID();
  const envelope = { jobId, jobType: 'demo.text', schemaVersion: 1, idempotencyScope: config.generation,
    idempotencyKey: jobId, groupingKey, createdAt: '2026-10-18T00:00:00.000Z', payload: { text: 'execution test' } };
  await pool.query("SELECT pgque.send($1,'pghelm.job',$2)", [config.queue, JSON.stringify(envelope)]);
  await pool.query('SELECT pgque.force_tick($1)', [config.queue]);
  await pool.query('SELECT pgque.ticker($1)', [config.queue]);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', accepted: 1 });
  return envelope;
}

async function owned(shardId: number, ttlMs = 10000): Promise<Lease> {
  const lease = await acquireLease(pool, shardId, randomUUID(), ttlMs);
  if (lease.status === 'unavailable') throw new Error('Fixture shard unavailable');
  return lease;
}
async function retryDue(shardId: number) {
  await pool.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM next_attempt_at-clock_timestamp()))::double precision+0.02)
    FROM pghelm.shard WHERE shard_id=$1`, [shardId]);
}
async function expired(shardId: number) {
  await pool.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM expires_at-clock_timestamp()))::double precision+0.02)
    FROM pghelm.shard WHERE shard_id=$1`, [shardId]);
}
async function state(shardId: number) {
  return (await pool.query('SELECT * FROM pghelm.shard WHERE shard_id=$1', [shardId])).rows[0];
}
async function blocked(client: PoolClient) {
  const pid = (client as PoolClient & { processID: number }).processID;
  for (let tries = 0; tries < 100; tries++) {
    if ((await pool.query('SELECT cardinality(pg_blocking_pids($1))>0 AS blocked', [pid])).rows[0]?.blocked) return;
    await delay(10);
  }
  throw new Error('Expected real PostgreSQL lock wait');
}
const failSql = 'SELECT pghelm.fail_attempt($1::int,$2::uuid,$3::bigint,$4::uuid,$5::text) AS value';
async function failureReady(terminal: boolean) {
  const shardId = nextShard++, job = await publish(shardId), lease = await owned(shardId);
  for (let index = 0; index < (terminal ? 2 : 0); index++) {
    const token = randomUUID();
    await startAttempt(pool, lease, token);
    await failAttempt(pool, lease, token, 'HANDLER_ERROR');
    await retryDue(shardId);
  }
  const attemptId = randomUUID();
  await startAttempt(pool, lease, attemptId);
  return { job, lease, attemptId };
}
async function crashExhausted() {
  const shardId = nextShard++, job = await publish(shardId);
  let lease = await owned(shardId, 200), last = '';
  for (let index = 0; index < 3; index++) {
    last = randomUUID();
    await startAttempt(pool, lease, last);
    await expired(shardId);
    lease = await owned(shardId, index === 2 ? 10000 : 200);
  }
  return { job, lease, last };
}

it('durably schedules a fenced handler failure instead of losing the active job', async () => {
  const shardId = nextShard++, owner = randomUUID(), attemptId = randomUUID();
  const job = await publish(shardId);
  const lease = await acquireLease(pool, shardId, owner, 5000);
  if (lease.status === 'unavailable') throw new Error('Fixture shard unavailable');
  await startAttempt(pool, lease, attemptId);
  const result = await pool.query('SELECT pghelm.fail_attempt($1::int,$2::uuid,$3::bigint,$4::uuid,$5::text) AS value',
    [shardId, owner, lease.epoch, attemptId, 'HANDLER_ERROR']);
  expect(result.rows[0]?.value).toMatchObject({ status: 'retry_scheduled', jobId: job.jobId, attemptId, terminal: false });
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'waiting', jobId: job.jobId });
});

it('retries the same head after exactly one second, succeeds and preserves the original failure replay', async () => {
  const shardId = nextShard++, first = randomUUID(), second = randomUUID();
  const job = await publish(shardId), lease = await owned(shardId);
  expect(await startAttempt(pool, lease, first)).toMatchObject({ status: 'started', envelope: job, attemptNo: 1 });
  const failed = await failAttempt(pool, lease, first, 'HANDLER_ERROR');
  expect((await pool.query('SELECT EXTRACT(epoch FROM next_attempt_at-recorded_at)*1000 AS ms FROM pghelm.attempt_outcome WHERE attempt_id=$1', [first])).rows[0]?.ms).toBe('1000.000000');
  expect(await startAttempt(pool, lease, second)).toMatchObject({ status: 'waiting' });
  expect((await pool.query('SELECT 1 FROM pghelm.attempt WHERE attempt_id=$1', [second])).rowCount).toBe(0);
  await retryDue(shardId);
  expect(await startAttempt(pool, lease, second)).toMatchObject({ status: 'started', jobId: job.jobId, attemptNo: 2 });
  expect(await completeAttempt(pool, lease, second)).toMatchObject({ status: 'completed' });
  await releaseLease(pool, lease);
  await owned(shardId);
  expect(await failAttempt(pool, lease, first, 'HANDLER_ERROR')).toEqual({ ...failed, status: 'already_failed' });
  expect((await pool.query('SELECT kind,attempt_id FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rows)
    .toEqual([{ kind: 'success', attempt_id: second }]);
});

it('bounds handler failures to three starts with exponential delay and advances a poison head only after terminal failure', async () => {
  const shardId = nextShard++, job = await publish(shardId), following = await publish(shardId), lease = await owned(shardId);
  let last = '';
  for (let attemptNo = 1; attemptNo <= 3; attemptNo++) {
    last = randomUUID();
    expect(await startAttempt(pool, lease, last)).toMatchObject({ status: 'started', jobId: job.jobId, attemptNo });
    const failed = await failAttempt(pool, lease, last, 'HANDLER_TIMEOUT');
    expect(failed.status).toBe(attemptNo === 3 ? 'terminal_failed' : 'retry_scheduled');
    if (attemptNo < 3) {
      expect((await pool.query('SELECT EXTRACT(epoch FROM next_attempt_at-recorded_at)*1000 AS ms FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows[0]?.ms)
        .toBe(attemptNo === 1 ? '1000.000000' : '2000.000000');
      expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'waiting', jobId: job.jobId });
      expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(0);
      await retryDue(shardId);
    }
  }
  await expect(completeAttempt(pool, lease, last)).rejects.toMatchObject({ code: 'P0001', message: 'ATTEMPT_MISMATCH' });
  expect((await pool.query('SELECT kind,outcome_kind,reason_code FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rows)
    .toEqual([{ kind: 'failure', outcome_kind: 'failure', reason_code: 'HANDLER_TIMEOUT' }]);
  expect(await failAttempt(pool, lease, last, 'HANDLER_TIMEOUT')).toMatchObject({ status: 'already_failed', terminal: true, nextAttemptAt: null });
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'started', jobId: following.jobId, attemptNo: 1 });
});

it('counts repeated crashes and terminalizes the third abandoned start without rewriting its outcome', async () => {
  const shardId = nextShard++, job = await publish(shardId), following = await publish(shardId);
  let lease = await owned(shardId, 250), last = '';
  for (let attemptNo = 1; attemptNo <= 3; attemptNo++) {
    last = randomUUID();
    expect(await startAttempt(pool, lease, last)).toMatchObject({ status: 'started', attemptNo });
    await expired(shardId);
    lease = await owned(shardId, attemptNo === 3 ? 5000 : 250);
  }
  const before = (await pool.query('SELECT * FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows[0];
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'terminalized', jobId: job.jobId, attemptId: last, errorCode: 'LEASE_EXPIRED' });
  expect((await pool.query('SELECT * FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows[0]).toEqual(before);
  expect((await pool.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job.jobId])).rows[0]?.n).toBe(3);
  expect((await pool.query('SELECT kind,outcome_kind,reason_code FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rows)
    .toEqual([{ kind: 'failure', outcome_kind: 'abandoned', reason_code: 'LEASE_EXPIRED' }]);
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'started', jobId: following.jobId, attemptNo: 1 });
});

it('fences wrong-owner, wrong-epoch and expired failure writes, including expiry during a proven lock wait', async () => {
  const shardId = nextShard++, job = await publish(shardId), lease = await owned(shardId, 800), attemptId = randomUUID();
  await startAttempt(pool, lease, attemptId);
  const before = await state(shardId);
  for (const input of [{ ...lease, owner: randomUUID() }, { ...lease, epoch: '2' }])
    await expect(failAttempt(pool, input, attemptId, 'HANDLER_ERROR')).rejects.toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
  expect(await state(shardId)).toEqual(before);
  await expect(failAttempt(pool, lease, randomUUID(), 'HANDLER_ERROR')).rejects.toMatchObject({ code: 'P0001', message: 'ATTEMPT_MISMATCH' });
  const held = await pool.connect(), stale = await pool.connect();
  try {
    await held.query('BEGIN');
    await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [shardId]);
    const failed = stale.query(failSql, [shardId, lease.owner, lease.epoch, attemptId, 'HANDLER_ERROR']).catch(error => error as unknown);
    await blocked(stale);
    await expired(shardId);
    await held.query('COMMIT');
    expect(await failed).toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
    expect(await state(shardId)).toEqual(before);
    expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(0);
  } finally { await held.query('ROLLBACK'); held.release(); stale.release(); }
  const replacement = await owned(shardId);
  await expect(failAttempt(pool, lease, attemptId, 'HANDLER_ERROR')).rejects.toMatchObject({ message: 'LEASE_NOT_CURRENT' });
  expect((await state(shardId)).owner).toBe(replacement.owner);
});

it('serializes competing success and failure into one immutable outcome', async () => {
  const { job, lease, attemptId } = await failureReady(false);
  const result = await Promise.allSettled([completeAttempt(pool, lease, attemptId), failAttempt(pool, lease, attemptId, 'HANDLER_ERROR')]);
  expect(result.filter(value => value.status === 'fulfilled')).toHaveLength(1);
  expect(result.find(value => value.status === 'rejected')).toMatchObject({ reason: { code: 'P0001', message: 'ATTEMPT_MISMATCH' } });
  const outcomes = (await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows;
  expect(outcomes).toHaveLength(1);
  expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(outcomes[0]?.kind === 'success' ? 1 : 0);
});

it.each([false, true])('rolls back failure and terminal state before COMMIT (exhausted=%s), including backend death', async terminal => {
  const { job, lease, attemptId } = await failureReady(terminal);
  const before = await state(lease.shardId);
  for (const kill of [false, true]) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(failSql, [lease.shardId, lease.owner, lease.epoch, attemptId, 'HANDLER_ERROR']);
      if (kill) {
        const pid = (await client.query('SELECT pg_backend_pid() pid')).rows[0]?.pid;
        const killed = once(client, 'error');
        expect((await pool.query('SELECT pg_terminate_backend($1) killed', [pid])).rows[0]?.killed).toBe(true);
        await killed;
      } else await client.query('ROLLBACK');
    } finally { client.release(kill); }
    expect(await state(lease.shardId)).toEqual(before);
    expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(0);
  }
  expect(await failAttempt(pool, lease, attemptId, 'HANDLER_ERROR')).toMatchObject({ status: terminal ? 'terminal_failed' : 'retry_scheduled' });
});

it.each([false, true])('reconciles a lost successful failure COMMIT reply without another outcome (exhausted=%s)', async terminal => {
  const { job, lease, attemptId } = await failureReady(terminal);
  const upstream = new URL(container!.getConnectionUri());
  const proxy = await createCommitResponseLossProxy({ host: upstream.hostname, port: Number(upstream.port) });
  upstream.hostname = '127.0.0.1'; upstream.port = String(proxy.port);
  const faulty = new Pool({ connectionString: upstream.toString(), ssl: false, max: 1 });
  try {
    await expect(failAttempt(faulty, lease, attemptId, 'HANDLER_ERROR')).rejects.toThrow();
    await proxy.commitObserved;
    const replay = await failAttempt(pool, lease, attemptId, 'HANDLER_ERROR');
    expect(replay).toMatchObject({ status: 'already_failed', terminal });
    expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(terminal ? 1 : 0);
  } finally { await faulty.end(); await proxy.close(); }
});

it('rolls back crash exhaustion, then survives its lost COMMIT reply without creating a fourth attempt', async () => {
  const { job, lease, last } = await crashExhausted();
  const before = await state(lease.shardId), client = await pool.connect();
  try {
    await client.query('BEGIN');
    expect((await client.query('SELECT pghelm.start_attempt($1,$2,$3,$4) value', [lease.shardId, lease.owner, lease.epoch, randomUUID()])).rows[0]?.value.status).toBe('terminalized');
    await client.query('ROLLBACK');
    expect(await state(lease.shardId)).toEqual(before);
    expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rowCount).toBe(0);
  } finally { client.release(); }
  const upstream = new URL(container!.getConnectionUri());
  const proxy = await createCommitResponseLossProxy({ host: upstream.hostname, port: Number(upstream.port) });
  upstream.hostname = '127.0.0.1'; upstream.port = String(proxy.port);
  const faulty = new Pool({ connectionString: upstream.toString(), ssl: false, max: 1 });
  try {
    await expect(startAttempt(faulty, lease, randomUUID())).rejects.toThrow();
    await proxy.commitObserved;
    expect((await pool.query('SELECT attempt_id,kind FROM pghelm.terminal WHERE job_id=$1', [job.jobId])).rows)
      .toEqual([{ attempt_id: last, kind: 'failure' }]);
    expect((await pool.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job.jobId])).rows[0]?.n).toBe(3);
    expect(await startAttempt(pool, lease, randomUUID())).toEqual({ status: 'idle' });
  } finally { await faulty.end(); await proxy.close(); }
});

it('allows only bounded failure reasons through the restricted worker role and rejects unsupported isolation', async () => {
  const grants = await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8');
  await pool.query(grants);
  await pool.query(grants);
  await pool.query("CREATE ROLE execution_worker LOGIN PASSWORD 'synthetic-test-only' IN ROLE pghelm_worker");
  const url = new URL(container!.getConnectionUri()); url.username = 'execution_worker'; url.password = 'synthetic-test-only';
  const worker = new Pool({ connectionString: url.toString(), max: 1 });
  const shardId = nextShard++, job = await publish(shardId), attemptId = randomUUID();
  try {
    await requireWorkerPrivileges(worker);
    const lease = await acquireLease(worker, shardId, randomUUID(), 10000);
    if (lease.status === 'unavailable') throw new Error('Fixture unavailable');
    await worker.query('CREATE TEMP TABLE attempt_outcome(attempt_id uuid,kind text)');
    await worker.query('SET search_path=pg_temp,public,pghelm');
    expect(await startAttempt(worker, lease, attemptId)).toMatchObject({ envelope: job });
    expect(await failAttempt(worker, lease, attemptId, 'HANDLER_ERROR')).toMatchObject({ status: 'retry_scheduled' });
    expect((await worker.query('SELECT 1 FROM pg_temp.attempt_outcome')).rowCount).toBe(0);
    expect((await pool.query('SELECT kind,reason_code FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual([{ kind: 'failure', reason_code: 'HANDLER_ERROR' }]);
    await expect(worker.query('SELECT * FROM pghelm.job')).rejects.toMatchObject({ code: '42501' });
    await expect(worker.query('UPDATE pghelm.shard SET next_attempt_at=NULL WHERE shard_id=$1', [shardId])).rejects.toMatchObject({ code: '42501' });
    await expect(worker.query("INSERT INTO pghelm.attempt_outcome(attempt_id,kind,recorded_at) VALUES($1,'success',clock_timestamp())", [attemptId]))
      .rejects.toMatchObject({ code: '42501' });
    const client = await worker.connect();
    try {
      for (const isolation of ['REPEATABLE READ', 'SERIALIZABLE']) {
        await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
        await expect(client.query(failSql, [shardId, lease.owner, lease.epoch, attemptId, 'HANDLER_ERROR'])).rejects.toMatchObject({ code: '25001' });
        await client.query('ROLLBACK');
      }
      for (const args of [[shardId, lease.owner, lease.epoch, attemptId, null],
        [shardId, lease.owner, lease.epoch, attemptId, 'arbitrary secret error'],
        [shardId, null, lease.epoch, attemptId, 'HANDLER_ERROR'], [shardId, lease.owner, null, attemptId, 'HANDLER_ERROR']])
        await expect(client.query(failSql, args)).rejects.toMatchObject({ code: '22023' });
      await expect(client.query(failSql, [shardId, lease.owner, lease.epoch, attemptId, 'HANDLER_TIMEOUT']))
        .rejects.toMatchObject({ code: 'P0001', message: 'ATTEMPT_MISMATCH' });
    } finally { client.release(); }
    expect((await pool.query(`SELECT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace,
      LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
      WHERE n.nspname='pghelm' AND p.proname='fail_attempt' AND a.grantee=0 AND a.privilege_type='EXECUTE') allowed`)).rows[0]?.allowed).toBe(false);
  } finally { await worker.end(); }
});

it('upgrades existing success and abandoned history without rewriting records, then enforces the retry cap', async () => {
  await pool.query('CREATE DATABASE execution_upgrade');
  const url = new URL(container!.getConnectionUri()); url.pathname = '/execution_upgrade';
  const old = new Pool({ connectionString: url.toString(), max: 2 });
  try {
    await migrate(old, undefined, '0003-leases.sql');
    await provisionSource(old, config);
    const successJob = randomUUID(), crashJob = randomUUID();
    for (const [jobId, shardId] of [[successJob, 0], [crashJob, 1]])
      await old.query(`INSERT INTO pghelm.job(job_id,idempotency_scope,idempotency_key,job_type,schema_version,
        shard_count,shard_id,producer_created_at,envelope) VALUES($1::uuid,'upgrade',$1::text,'demo.text',1,64,$2,clock_timestamp(),'{}')`, [jobId, shardId]);
    const success = await acquireLease(old, 0, randomUUID(), 10000);
    if (success.status === 'unavailable') throw new Error('Fixture unavailable');
    const successfulAttempt = randomUUID();
    await startAttempt(old, success, successfulAttempt);
    await completeAttempt(old, success, successfulAttempt);
    let crashLease = await acquireLease(old, 1, randomUUID(), 150);
    if (crashLease.status === 'unavailable') throw new Error('Fixture unavailable');
    let last = '';
    for (let index = 0; index < 3; index++) {
      last = randomUUID();
      await startAttempt(old, crashLease, last);
      await old.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM expires_at-clock_timestamp()))::double precision+0.02)
        FROM pghelm.shard WHERE shard_id=1`);
      const acquired = await acquireLease(old, 1, randomUUID(), index === 2 ? 10000 : 150);
      if (acquired.status === 'unavailable') throw new Error('Expired fixture unavailable');
      crashLease = acquired;
    }
    const outcomes = (await old.query('SELECT attempt_id,kind,recorded_at FROM pghelm.attempt_outcome ORDER BY attempt_id')).rows;
    const terminals = (await old.query('SELECT job_id,attempt_id,kind,accepted_at FROM pghelm.terminal ORDER BY job_id')).rows;
    await migrate(old);
    await migrate(old);
    expect((await old.query('SELECT attempt_id,kind,recorded_at FROM pghelm.attempt_outcome ORDER BY attempt_id')).rows).toEqual(outcomes);
    expect((await old.query('SELECT job_id,attempt_id,kind,accepted_at FROM pghelm.terminal ORDER BY job_id')).rows).toEqual(terminals);
    expect((await old.query('SELECT outcome_kind FROM pghelm.terminal WHERE job_id=$1', [successJob])).rows).toEqual([{ outcome_kind: 'success' }]);
    expect(await startAttempt(old, crashLease, randomUUID())).toMatchObject({ status: 'terminalized', jobId: crashJob, attemptId: last });
    expect((await old.query('SELECT reason_code FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows).toEqual([{ reason_code: null }]);
    expect((await old.query('SELECT kind,outcome_kind,reason_code FROM pghelm.terminal WHERE job_id=$1', [crashJob])).rows)
      .toEqual([{ kind: 'failure', outcome_kind: 'abandoned', reason_code: 'LEASE_EXPIRED' }]);
  } finally { await old.end(); }
});
