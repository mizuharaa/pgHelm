import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';
import { acquireLease, startAttempt, completeAttempt, failAttempt, type Lease } from '../../src/leases.js';
import { boundTransactionTime, transaction } from '../../src/db.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

const config = { queue: 'watchdog_sql', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 64, maxBatchEvents: 500, pollMs: 100 };
let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
let watchdog: Pool;
let nextShard = 0;
const expirySql = 'SELECT pghelm.expire_shard($1::integer) AS value';

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 6 });
  await migrate(pool);
  await provisionSource(pool, config);
  await pool.query('REVOKE USAGE ON LANGUAGE plpgsql FROM PUBLIC');
  await pool.query(await readFile(new URL('../../infra/watchdog-role.sql', import.meta.url), 'utf8'));
  await pool.query("CREATE ROLE watchdog_sql LOGIN PASSWORD 'synthetic-test-only' IN ROLE pghelm_watchdog");
  const url = new URL(container.getConnectionUri()); url.username = 'watchdog_sql'; url.password = 'synthetic-test-only';
  watchdog = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 5000 });
});
afterAll(async () => { await watchdog?.end(); await pool?.end(); await container?.stop(); });

async function publish(shardId: number) {
  let groupingKey = '';
  for (let index = 0; ; index++) {
    groupingKey = `watchdog-${shardId}-${index}`;
    if (createHash('sha256').update(groupingKey).digest().readUInt32BE(0) % 64 === shardId) break;
  }
  const jobId = randomUUID();
  await pool.query("SELECT pgque.send($1,'pghelm.job',$2)", [config.queue, JSON.stringify({ jobId,
    jobType: 'demo.text', schemaVersion: 1, idempotencyScope: config.generation, idempotencyKey: jobId,
    groupingKey, createdAt: '2026-10-18T00:00:00.000Z', payload: { text: 'watchdog SQL test' } })]);
  await pool.query('SELECT pgque.force_tick($1)', [config.queue]);
  await pool.query('SELECT pgque.ticker($1)', [config.queue]);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', accepted: 1 });
  return jobId;
}
async function owned(shardId: number, ttlMs = 10000): Promise<Lease> {
  const lease = await acquireLease(pool, shardId, randomUUID(), ttlMs);
  if (lease.status === 'unavailable') throw new Error('Fixture shard unavailable');
  return lease;
}
async function expired(shardId: number) {
  await pool.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM expires_at-clock_timestamp()))::double precision+0.02)
    FROM pghelm.shard WHERE shard_id=$1`, [shardId]);
}
async function state(shardId: number) {
  return (await pool.query('SELECT * FROM pghelm.shard WHERE shard_id=$1', [shardId])).rows[0]!;
}
async function expire(db: Pool | PoolClient, shardId: number) {
  return (await db.query(expirySql, [shardId])).rows[0]!.value;
}
async function blocked(client: PoolClient) {
  const pid = (client as PoolClient & { processID: number }).processID;
  for (let tries = 0; tries < 100; tries++) {
    if ((await pool.query('SELECT cardinality(pg_blocking_pids($1))>0 AS blocked', [pid])).rows[0]?.blocked) return;
    await delay(10);
  }
  throw new Error('Expected real PostgreSQL lock wait');
}
async function active(ttlMs = 200) {
  const shardId = nextShard++, jobId = await publish(shardId), attemptId = randomUUID();
  const lease = await owned(shardId, ttlMs);
  await startAttempt(pool, lease, attemptId);
  return { shardId, jobId, attemptId, lease };
}

it('revokes an expired active shard atomically while preserving its durable head and budget', async () => {
  const shardId = nextShard++, jobId = await publish(shardId), attemptId = randomUUID();
  const lease = await owned(shardId, 200);
  await startAttempt(pool, lease, attemptId);
  await expired(shardId);
  const before = await state(shardId);
  const result = (await pool.query(expirySql, [shardId])).rows[0]?.value;
  expect(result).toMatchObject({ status: 'expired', shardId, epoch: '2', previousOwner: lease.owner, jobId, attemptId });
  expect(new Date(result.expiredAt)).toEqual(before.expires_at);
  expect(new Date(result.recoveredAt).getTime()).toBeGreaterThanOrEqual(before.expires_at.getTime());
  expect(await state(shardId)).toEqual({ ...before, owner: null, epoch: '2', expires_at: null, active_attempt_id: null });
  expect((await pool.query('SELECT kind,reason_code FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
    .toEqual([{ kind: 'abandoned', reason_code: 'LEASE_EXPIRED' }]);
  expect((await pool.query("SELECT epoch,owner FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rows)
    .toEqual([{ epoch: '2', owner: lease.owner }]);
  expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [jobId])).rowCount).toBe(0);
});

it('provisions a restricted watchdog without PgQue execution or job payload access, even with PUBLIC language usage revoked', async () => {
  const grants = await readFile(new URL('../../infra/watchdog-role.sql', import.meta.url), 'utf8');
  await pool.query(grants);
  const { shardId, attemptId } = await active();
  await expired(shardId);
  await watchdog.query('CREATE TEMP TABLE shard(shard_id int,owner uuid)');
  await watchdog.query('SET search_path=pg_temp,public,pghelm');
  expect(await transaction(watchdog, async client => {
    await boundTransactionTime(client);
    return expire(client, shardId);
  })).toMatchObject({ status: 'expired', attemptId });
  expect((await watchdog.query('SELECT * FROM pg_temp.shard')).rowCount).toBe(0);
  expect((await watchdog.query('SELECT job_id,shard_id,ingest_seq,staged_at FROM pghelm.job')).rowCount).toBeGreaterThan(0);
  expect((await watchdog.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('pghelm','pgque') AND has_function_privilege(current_user,p.oid,'EXECUTE') ORDER BY p.proname`)).rows)
    .toEqual([{ proname: 'expire_shard' }]);
  expect((await watchdog.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('pgque_reader','pgque_writer','pgque_admin')
    AND pg_has_role(current_user,oid,'MEMBER')`)).rows).toEqual([]);
  for (const sql of ['SELECT envelope FROM pghelm.job', 'SELECT * FROM pghelm.job',
    'SELECT * FROM pghelm.attempt', 'SELECT * FROM pghelm.ingress_event',
    'UPDATE pghelm.shard SET owner=NULL', 'DELETE FROM pghelm.job',
    "INSERT INTO pghelm.coordination_event(shard_id,epoch,owner,kind,occurred_at) VALUES(0,1,gen_random_uuid(),'expired',clock_timestamp())",
    'CREATE TABLE pghelm.forbidden(id int)', "SELECT pgque.ticker('watchdog_sql')"])
    await expect(watchdog.query(sql)).rejects.toMatchObject({ code: '42501' });
  // Upstream PUBLIC reads remain: provisioning adds no PgQue role or ACL grant.
  expect((await watchdog.query('SELECT 1 FROM pgque.queue LIMIT 1')).rowCount).toBe(1);
});

it('distinguishes current, unowned and missing observations without changing ownership history', async () => {
  const shardId = nextShard++, lease = await owned(shardId), before = await state(shardId);
  expect(await expire(watchdog, shardId)).toEqual({ status: 'current', shardId });
  expect(await state(shardId)).toEqual(before);
  const unowned = nextShard++;
  expect(await expire(watchdog, unowned)).toEqual({ status: 'unowned', shardId: unowned });
  expect(await expire(watchdog, 4095)).toEqual({ status: 'missing', shardId: 4095 });
  expect((await pool.query('SELECT epoch,owner,kind FROM pghelm.coordination_event WHERE shard_id=$1', [shardId])).rows)
    .toEqual([{ epoch: '1', owner: lease.owner, kind: 'acquired' }]);
});

it('arbitrates two restricted watchdogs on the same expired attempt and makes replay a no-op', async () => {
  const { shardId, attemptId } = await active();
  await expired(shardId);
  const first = await watchdog.connect(), second = await watchdog.connect();
  try {
    await first.query('BEGIN');
    expect(await expire(first, shardId)).toMatchObject({ status: 'expired', epoch: '2' });
    await second.query('BEGIN');
    expect(await expire(second, shardId)).toEqual({ status: 'busy', shardId });
    await second.query('COMMIT');
    await first.query('COMMIT');
    expect(await expire(second, shardId)).toEqual({ status: 'unowned', shardId });
    expect(await expire(first, shardId)).toEqual({ status: 'unowned', shardId });
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual([{ kind: 'abandoned' }]);
    expect((await pool.query("SELECT epoch FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rows)
      .toEqual([{ epoch: '2' }]);
  } finally { await first.query('ROLLBACK'); await second.query('ROLLBACK'); first.release(); second.release(); }
});

it('skips a busy shard and recovers another in the same connection, then revisits the first', async () => {
  const first = await active(), second = await active();
  await expired(first.shardId); await expired(second.shardId);
  const held = await pool.connect(), scanner = await watchdog.connect();
  try {
    await held.query('BEGIN');
    await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [first.shardId]);
    await scanner.query('BEGIN');
    expect(await expire(scanner, first.shardId)).toEqual({ status: 'busy', shardId: first.shardId });
    await scanner.query('COMMIT');
    expect(await expire(scanner, second.shardId)).toMatchObject({ status: 'expired' });
    await held.query('COMMIT');
    expect(await expire(scanner, first.shardId)).toMatchObject({ status: 'expired' });
  } finally { await held.query('ROLLBACK'); held.release(); scanner.release(); }
});

it('uses fresh database time even when the transaction started before lease expiry', async () => {
  const { shardId } = await active(), client = await watchdog.connect();
  try {
    await client.query('BEGIN');
    await expired(shardId);
    expect((await client.query('SELECT now()<expires_at AS stale FROM pghelm.shard WHERE shard_id=$1', [shardId])).rows[0]?.stale).toBe(true);
    expect(await expire(client, shardId)).toMatchObject({ status: 'expired' });
    await client.query('COMMIT');
  } finally { await client.query('ROLLBACK'); client.release(); }
});

const workerSql = {
  renewal: 'SELECT pghelm.renew_lease($1::int,$2::uuid,$3::bigint,10000) value',
  completion: 'SELECT pghelm.complete_attempt($1::int,$2::uuid,$3::bigint,$4::uuid) value',
  failure: "SELECT pghelm.fail_attempt($1::int,$2::uuid,$3::bigint,$4::uuid,'HANDLER_ERROR') value",
};
it.each(['renewal', 'completion', 'failure'] as const)('lets %s serialize before expiry without abandoning its accepted outcome', async kind => {
  const { shardId, attemptId, lease } = await active(800), client = await pool.connect();
  try {
    await client.query('BEGIN');
    const args = [shardId, lease.owner, lease.epoch, ...(kind === 'renewal' ? [] : [attemptId])];
    await client.query(workerSql[kind], args);
    expect(await expire(watchdog, shardId)).toEqual({ status: 'busy', shardId });
    if (kind !== 'renewal') await expired(shardId);
    await client.query('COMMIT');
    expect(await expire(watchdog, shardId)).toMatchObject({ status: kind === 'renewal' ? 'current' : 'expired' });
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual(kind === 'renewal' ? [] : [{ kind: kind === 'completion' ? 'success' : 'failure' }]);
  } finally { await client.query('ROLLBACK'); client.release(); }
});

it.each(['renewal', 'completion', 'failure'] as const)('fences %s queued behind committed watchdog expiry', async kind => {
  const { shardId, attemptId, lease } = await active();
  await expired(shardId);
  const held = await watchdog.connect(), stale = await pool.connect();
  try {
    await held.query('BEGIN');
    expect(await expire(held, shardId)).toMatchObject({ status: 'expired', epoch: '2' });
    const args = [shardId, lease.owner, lease.epoch, ...(kind === 'renewal' ? [] : [attemptId])];
    const result = stale.query(workerSql[kind], args).catch(error => error as unknown);
    await blocked(stale);
    await held.query('COMMIT');
    expect(await result).toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual([{ kind: 'abandoned' }]);
    expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE attempt_id=$1', [attemptId])).rowCount).toBe(0);
  } finally { await held.query('ROLLBACK'); held.release(); stale.release(); }
});

it.each([false, true])('arbitrates direct worker takeover versus watchdog expiry (watchdog first=%s)', async watchdogFirst => {
  const { shardId, attemptId } = await active();
  await expired(shardId);
  const held = await pool.connect(), owner = randomUUID();
  try {
    await held.query('BEGIN');
    if (watchdogFirst) {
      expect(await expire(held, shardId)).toMatchObject({ status: 'expired', epoch: '2' });
      expect(await acquireLease(pool, shardId, owner, 10000)).toEqual({ status: 'unavailable' });
    } else {
      expect((await held.query('SELECT pghelm.acquire_lease($1,$2,10000) value', [shardId, owner])).rows[0]?.value)
        .toMatchObject({ status: 'taken_over', epoch: '2' });
      expect(await expire(watchdog, shardId)).toEqual({ status: 'busy', shardId });
    }
    await held.query('COMMIT');
    expect(await acquireLease(pool, shardId, owner, 10000))
      .toMatchObject({ status: watchdogFirst ? 'acquired' : 'already_owned', epoch: watchdogFirst ? '3' : '2' });
    expect(await expire(watchdog, shardId)).toEqual({ status: 'current', shardId });
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual([{ kind: 'abandoned' }]);
    expect((await pool.query("SELECT 1 FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rowCount)
      .toBe(watchdogFirst ? 1 : 0);
  } finally { await held.query('ROLLBACK'); held.release(); }
});

it.each([false, true])('rolls back abandonment, ownership and audit together (backend terminated=%s)', async kill => {
  const { shardId, attemptId } = await active();
  await expired(shardId);
  const before = await state(shardId), client = await watchdog.connect();
  try {
    await client.query('BEGIN');
    expect(await expire(client, shardId)).toMatchObject({ status: 'expired' });
    if (kill) {
      const pid = (await client.query('SELECT pg_backend_pid() pid')).rows[0]?.pid;
      const killed = once(client, 'error');
      expect((await pool.query('SELECT pg_terminate_backend($1) killed', [pid])).rows[0]?.killed).toBe(true);
      await killed;
    } else await client.query('ROLLBACK');
  } finally { client.release(kill); }
  expect(await state(shardId)).toEqual(before);
  expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rowCount).toBe(0);
  expect((await pool.query("SELECT 1 FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rowCount).toBe(0);
  expect(await expire(watchdog, shardId)).toMatchObject({ status: 'expired', epoch: '2' });
});

it('survives a lost successful COMMIT reply without duplicate revocation or abandonment', async () => {
  const { shardId, attemptId } = await active();
  await expired(shardId);
  const url = new URL(container!.getConnectionUri());
  const proxy = await createCommitResponseLossProxy({ host: url.hostname, port: Number(url.port) });
  url.hostname = '127.0.0.1'; url.port = String(proxy.port); url.username = 'watchdog_sql'; url.password = 'synthetic-test-only';
  const faulty = new Pool({ connectionString: url.toString(), ssl: false, max: 1 });
  try {
    await expect(transaction(faulty, client => expire(client, shardId))).rejects.toThrow();
    await proxy.commitObserved;
    expect(await expire(watchdog, shardId)).toEqual({ status: 'unowned', shardId });
    expect((await state(shardId)).epoch).toBe('2');
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rows)
      .toEqual([{ kind: 'abandoned' }]);
    expect((await pool.query("SELECT epoch FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rows)
      .toEqual([{ epoch: '2' }]);
  } finally { await faulty.end(); await proxy.close(); }
});

it('preserves a retry deadline and head across revocation without prematurely running the next job', async () => {
  const { shardId, attemptId, lease, jobId } = await active(300);
  await failAttempt(pool, lease, attemptId, 'HANDLER_ERROR');
  await publish(shardId);
  await expired(shardId);
  const before = await state(shardId);
  expect(await expire(watchdog, shardId)).toMatchObject({ status: 'expired', attemptId: null, jobId });
  expect(await state(shardId)).toEqual({ ...before, owner: null, expires_at: null, epoch: '2' });
  const replacement = await owned(shardId), nextAttempt = randomUUID();
  expect(await startAttempt(pool, replacement, nextAttempt)).toMatchObject({ status: 'waiting', jobId });
  expect((await pool.query('SELECT 1 FROM pghelm.attempt WHERE attempt_id=$1', [nextAttempt])).rowCount).toBe(0);
  await pool.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM next_attempt_at-clock_timestamp()))::double precision+0.02)
    FROM pghelm.shard WHERE shard_id=$1`, [shardId]);
  expect(await startAttempt(pool, replacement, nextAttempt)).toMatchObject({ status: 'started', jobId, attemptNo: 2 });
});

it('preserves three abandoned starts for worker terminalization without inventing a fourth attempt', async () => {
  const shardId = nextShard++, jobId = await publish(shardId), followingJob = await publish(shardId);
  let last = '';
  for (let attemptNo = 1; attemptNo <= 3; attemptNo++) {
    const lease = await owned(shardId, 200);
    last = randomUUID();
    expect(await startAttempt(pool, lease, last)).toMatchObject({ status: 'started', jobId, attemptNo });
    await expired(shardId);
    expect(await expire(watchdog, shardId)).toMatchObject({ status: 'expired', epoch: String(attemptNo * 2) });
  }
  expect(await state(shardId)).toMatchObject({ owner: null, current_job_id: jobId, attempt_count: 3, active_attempt_id: null });
  expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [jobId])).rowCount).toBe(0);
  const lease = await owned(shardId), outcome = (await pool.query('SELECT * FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows;
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'terminalized', jobId, attemptId: last });
  expect((await pool.query('SELECT * FROM pghelm.attempt_outcome WHERE attempt_id=$1', [last])).rows).toEqual(outcome);
  expect((await pool.query('SELECT count(*)::int count FROM pghelm.attempt WHERE job_id=$1', [jobId])).rows[0]?.count).toBe(3);
  expect(await startAttempt(pool, lease, randomUUID())).toMatchObject({ status: 'started', jobId: followingJob, attemptNo: 1 });
});

it('revokes an expired idle lease without manufacturing attempt or job identities', async () => {
  const shardId = nextShard++, lease = await owned(shardId, 100);
  await expired(shardId);
  expect(await expire(watchdog, shardId)).toMatchObject({ status: 'expired', shardId, previousOwner: lease.owner,
    epoch: '2', attemptId: null, jobId: null });
  expect((await pool.query('SELECT 1 FROM pghelm.attempt WHERE shard_id=$1', [shardId])).rowCount).toBe(0);
});

it('rejects invalid input and unsupported isolation before changing any shard', async () => {
  const { shardId } = await active();
  await expired(shardId);
  const before = await state(shardId), client = await watchdog.connect();
  try {
    for (const input of [null, -1, 4096])
      await expect(client.query(expirySql, [input])).rejects.toMatchObject({ code: '22023', message: 'INVALID_SHARD_INPUT' });
    for (const isolation of ['REPEATABLE READ', 'SERIALIZABLE']) {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      await expect(expire(client, shardId)).rejects.toMatchObject({ code: '25001', message: 'READ_COMMITTED_REQUIRED' });
      await client.query('ROLLBACK');
    }
    expect(await state(shardId)).toEqual(before);
  } finally { await client.query('ROLLBACK'); client.release(); }
});

it('fails epoch overflow atomically instead of accepting an unfenced recovery', async () => {
  const shardId = nextShard++, jobId = await publish(shardId), attemptId = randomUUID();
  await pool.query("UPDATE pghelm.shard SET epoch=9223372036854775806 WHERE shard_id=$1", [shardId]);
  const lease = await owned(shardId, 200);
  expect(lease.epoch).toBe('9223372036854775807');
  await startAttempt(pool, lease, attemptId);
  await expired(shardId);
  const before = await state(shardId);
  await expect(expire(watchdog, shardId)).rejects.toMatchObject({ code: '22003' });
  expect(await state(shardId)).toEqual(before);
  expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [attemptId])).rowCount).toBe(0);
  expect((await pool.query("SELECT 1 FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rowCount).toBe(0);
  expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [jobId])).rowCount).toBe(0);
});

it('fails closed on inconsistent immutable history instead of silently hiding duplicate abandonment', async () => {
  const { shardId, attemptId } = await active();
  await expired(shardId);
  await pool.query("INSERT INTO pghelm.attempt_outcome(attempt_id,kind,recorded_at,reason_code) VALUES($1,'abandoned',clock_timestamp(),'LEASE_EXPIRED')", [attemptId]);
  const before = await state(shardId);
  await expect(expire(watchdog, shardId)).rejects.toMatchObject({ code: '23505' });
  expect(await state(shardId)).toEqual(before);
  expect((await pool.query("SELECT 1 FROM pghelm.coordination_event WHERE shard_id=$1 AND kind='expired'", [shardId])).rowCount).toBe(0);
});

it('upgrades populated Slice 4 success, failure and abandoned history without rewriting records or checksums', async () => {
  await pool.query('CREATE DATABASE watchdog_upgrade');
  const url = new URL(container!.getConnectionUri()); url.pathname = '/watchdog_upgrade';
  const old = new Pool({ connectionString: url.toString(), max: 2 });
  try {
    await migrate(old, undefined, '0004-execution.sql');
    await provisionSource(old, config);
    const successJob = randomUUID(), failedJob = randomUUID(), crashedJob = randomUUID();
    for (const [jobId, shardId] of [[successJob, 0], [failedJob, 1], [crashedJob, 2]])
      await old.query(`INSERT INTO pghelm.job(job_id,idempotency_scope,idempotency_key,job_type,schema_version,
        shard_count,shard_id,producer_created_at,envelope) VALUES($1::uuid,'upgrade',$1::text,'demo.text',1,64,$2,clock_timestamp(),'{}')`, [jobId, shardId]);
    for (const shardId of [0, 1]) {
      const lease = await acquireLease(old, shardId, randomUUID(), 10000);
      if (lease.status === 'unavailable') throw new Error('Fixture shard unavailable');
      for (let attemptNo = 1; attemptNo <= (shardId === 0 ? 1 : 3); attemptNo++) {
        const attemptId = randomUUID();
        await startAttempt(old, lease, attemptId);
        if (shardId === 0) await completeAttempt(old, lease, attemptId);
        else {
          await failAttempt(old, lease, attemptId, 'HANDLER_ERROR');
          if (attemptNo < 3)
            await old.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM next_attempt_at-clock_timestamp()))::double precision+0.02)
              FROM pghelm.shard WHERE shard_id=$1`, [shardId]);
        }
      }
    }
    const lease = await acquireLease(old, 2, randomUUID(), 200);
    if (lease.status === 'unavailable') throw new Error('Fixture shard unavailable');
    await startAttempt(old, lease, randomUUID());
    await old.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM expires_at-clock_timestamp()))::double precision+0.02)
      FROM pghelm.shard WHERE shard_id=2`);
    await acquireLease(old, 2, randomUUID(), 10000);
    const history = await old.query('SELECT * FROM pghelm.attempt_outcome ORDER BY attempt_id');
    const terminals = await old.query('SELECT * FROM pghelm.terminal ORDER BY job_id');
    const audit = await old.query('SELECT * FROM pghelm.coordination_event ORDER BY event_id');
    const jobs = await old.query('SELECT * FROM pghelm.job ORDER BY ingest_seq');
    const ledger = await old.query('SELECT * FROM public.pghelm_migration ORDER BY name');
    expect(history.rows.map(row => row.kind).sort()).toEqual(['abandoned', 'failure', 'failure', 'failure', 'success']);
    expect(terminals.rows.map(row => row.kind).sort()).toEqual(['failure', 'success']);
    await migrate(old);
    await migrate(old);
    expect((await old.query('SELECT * FROM pghelm.attempt_outcome ORDER BY attempt_id')).rows).toEqual(history.rows);
    expect((await old.query('SELECT * FROM pghelm.terminal ORDER BY job_id')).rows).toEqual(terminals.rows);
    expect((await old.query('SELECT * FROM pghelm.coordination_event ORDER BY event_id')).rows).toEqual(audit.rows);
    expect((await old.query('SELECT * FROM pghelm.job ORDER BY ingest_seq')).rows).toEqual(jobs.rows);
    expect((await old.query("SELECT * FROM public.pghelm_migration WHERE name<='0004-execution.sql' ORDER BY name")).rows).toEqual(ledger.rows);
    expect((await old.query("SELECT 1 FROM public.pghelm_migration WHERE name='0005-watchdog.sql'")).rowCount).toBe(1);
    expect(await expire(old, 3)).toEqual({ status: 'unowned', shardId: 3 });
  } finally { await old.end(); }
});
