import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client, Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';
import type { DispatchConfig } from '../../src/config.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

type Connection = Pool | PoolClient | Client;
type Transition = 'acquire_lease' | 'renew_lease' | 'release_lease' | 'start_attempt' | 'complete_attempt';
type Result = { status: string; shardId: number; owner: string; epoch: string; expiresAt: string;
  jobId: string; attemptId: string; attemptNo: number };
const signatures: Record<Transition, string> = {
  acquire_lease: '$1::int,$2::uuid,$3::int', renew_lease: '$1::int,$2::uuid,$3::bigint,$4::int',
  release_lease: '$1::int,$2::uuid,$3::bigint', start_attempt: '$1::int,$2::uuid,$3::bigint,$4::uuid',
  complete_attempt: '$1::int,$2::uuid,$3::bigint,$4::uuid',
};
const config: DispatchConfig = { queue: 'lease_fixture', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 64, maxBatchEvents: 500, pollMs: 100 };

let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
let nextShard = 1;

async function call(db: Connection, name: Transition, args: unknown[]): Promise<Result> {
  return (await db.query<{ value: Result }>(`SELECT pghelm.${name}(${signatures[name]}) AS value`, args)).rows[0]!.value;
}
async function state(shard: number) {
  return (await pool.query('SELECT * FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]!;
}
async function expiry(shard: number) {
  await pool.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM expires_at-clock_timestamp()))::double precision+0.03)
    FROM pghelm.shard WHERE shard_id=$1`, [shard]);
  expect((await pool.query('SELECT expires_at<=clock_timestamp() AS expired FROM pghelm.shard WHERE shard_id=$1', [shard])).rows[0]?.expired).toBe(true);
}
async function publish(shard: number, count = 1, dispatch = true) {
  let groupingKey = '';
  for (let index = 0; ; index++) {
    groupingKey = `shard-${shard}-${index}`;
    if (createHash('sha256').update(groupingKey).digest().readUInt32BE(0) % 64 === shard) break;
  }
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const jobId = randomUUID(); ids.push(jobId);
    await pool.query("SELECT pgque.send($1,'pghelm.job',$2)", [config.queue, JSON.stringify({ jobId,
      jobType: 'demo.text', schemaVersion: 1, idempotencyScope: config.generation, idempotencyKey: jobId,
      groupingKey, createdAt: '2026-10-18T00:00:00.000Z', payload: { text: 'lease test' } })]);
  }
  await pool.query('SELECT pgque.force_tick($1)', [config.queue]);
  await pool.query('SELECT pgque.ticker($1)', [config.queue]);
  if (dispatch) {
    expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', accepted: count });
    expect((await pool.query('SELECT DISTINCT shard_id FROM pghelm.job WHERE job_id=ANY($1::uuid[])', [ids])).rows).toEqual([{ shard_id: shard }]);
  }
  return ids;
}
async function blocked(client: PoolClient) {
  const pid = (client as PoolClient & { processID: number }).processID;
  for (let tries = 0; tries < 100; tries++) {
    if ((await pool.query('SELECT cardinality(pg_blocking_pids($1))>0 AS waiting', [pid])).rows[0]?.waiting) return;
    await delay(10);
  }
  throw new Error('Expected a real PostgreSQL lock wait');
}
async function noTerminal(job: string) {
  expect((await pool.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job])).rowCount).toBe(0);
}
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 8, statement_timeout: 8000, lock_timeout: 5000 });
  await migrate(pool);
  await provisionSource(pool, config);
});
afterAll(async () => { await pool?.end(); await container?.stop(); });

it('acquires a lease through the public SQL function', async () => {
  const owner = randomUUID();
  const result = await pool.query('SELECT pghelm.acquire_lease($1::int,$2::uuid,$3::int) AS value', [0, owner, 5000]);
  expect(result.rows[0]?.value).toMatchObject({ status: 'acquired', shardId: 0, owner, epoch: '1' });
});

describe.sequential('Slice 3 real PostgreSQL ownership and fencing', () => {
  it('arbitrates two owners, reconciles without renewal, skips held locks and audits post-transition epochs', async () => {
    const shard = nextShard++;
    const owners = [randomUUID(), randomUUID()];
    const results = await Promise.all(owners.map(owner => call(pool, 'acquire_lease', [shard, owner, 5000])));
    expect(results.map(result => result.status).sort()).toEqual(['acquired', 'unavailable']);
    const winner = results.find(result => result.status === 'acquired')!;
    const before = await state(shard);
    expect(await call(pool, 'acquire_lease', [shard, winner.owner, 60000])).toMatchObject({ status: 'already_owned', epoch: '1' });
    expect((await state(shard)).expires_at).toEqual(before.expires_at);
    const held = await pool.connect();
    try {
      await held.query('BEGIN');
      await call(held, 'renew_lease', [shard, winner.owner, '1', 5000]);
      expect(await call(pool, 'acquire_lease', [shard, randomUUID(), 5000])).toEqual({ status: 'unavailable' });
      expect(await call(pool, 'acquire_lease', [nextShard++, randomUUID(), 5000])).toMatchObject({ status: 'acquired' });
      await held.query('COMMIT');
    } finally { await held.query('ROLLBACK'); held.release(); }
    expect(await call(pool, 'release_lease', [shard, winner.owner, '1'])).toMatchObject({ status: 'released', epoch: '2' });
    expect(await call(pool, 'acquire_lease', [shard, randomUUID(), 5000])).toMatchObject({ status: 'acquired', epoch: '3' });
    expect((await pool.query('SELECT epoch::text,kind FROM pghelm.coordination_event WHERE shard_id=$1 ORDER BY event_id', [shard])).rows)
      .toEqual([{ epoch: '1', kind: 'acquired' }, { epoch: '2', kind: 'released' }, { epoch: '3', kind: 'acquired' }]);
  });

  it('takes over an expired active head, fences every stale mutation and accepts one replacement completion', async () => {
    const shard = nextShard++, owner = randomUUID(), replacement = randomUUID(), first = randomUUID(), second = randomUUID();
    const [job] = await publish(shard);
    await call(pool, 'acquire_lease', [shard, owner, 300]);
    expect(await call(pool, 'start_attempt', [shard, owner, '1', first])).toMatchObject({ status: 'started', jobId: job, attemptNo: 1 });
    await expiry(shard);
    expect(await call(pool, 'acquire_lease', [shard, replacement, 5000])).toMatchObject({ status: 'taken_over', epoch: '2' });
    expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [first])).rows).toEqual([{ kind: 'abandoned' }]);
    for (const [name, args] of [
      ['renew_lease', [shard, owner, '1', 5000]], ['release_lease', [shard, owner, '1']],
      ['start_attempt', [shard, owner, '1', randomUUID()]], ['complete_attempt', [shard, owner, '1', first]],
    ] as [Transition, unknown[]][]) await expect(call(pool, name, args)).rejects.toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
    await noTerminal(job!);
    expect(await call(pool, 'start_attempt', [shard, replacement, '2', second])).toMatchObject({ jobId: job, attemptNo: 2, epoch: '2' });
    expect(await call(pool, 'complete_attempt', [shard, replacement, '2', second])).toMatchObject({ status: 'completed', jobId: job });
    await call(pool, 'release_lease', [shard, replacement, '2']);
    await call(pool, 'acquire_lease', [shard, randomUUID(), 5000]);
    const before = await state(shard);
    expect(await call(pool, 'complete_attempt', [shard, replacement, '2', second])).toMatchObject({ status: 'already_completed' });
    expect(await state(shard)).toEqual(before);
    expect((await pool.query('SELECT attempt_id FROM pghelm.terminal WHERE job_id=$1', [job])).rows).toEqual([{ attempt_id: second }]);
  });

  it('serializes competing starts, preserves tokens and advances only completed ingestion heads', async () => {
    const shard = nextShard++, owner = randomUUID();
    const jobs = await publish(shard, 2);
    await call(pool, 'acquire_lease', [shard, owner, 5000]);
    const beforeStart = await state(shard);
    await expect(call(pool, 'start_attempt', [shard, owner, '2', randomUUID()]))
      .rejects.toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
    expect(await state(shard)).toEqual(beforeStart);
    expect((await pool.query('SELECT 1 FROM pghelm.attempt WHERE shard_id=$1', [shard])).rowCount).toBe(0);
    const tokens = [randomUUID(), randomUUID()];
    const starts = await Promise.allSettled(tokens.map(token => call(pool, 'start_attempt', [shard, owner, '1', token])));
    expect(starts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(starts.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'P0001', message: 'ATTEMPT_ACTIVE' } });
    const active = (await state(shard)).active_attempt_id as string;
    const beforeComplete = await state(shard);
    await expect(call(pool, 'complete_attempt', [shard, owner, '2', active]))
      .rejects.toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
    expect(await state(shard)).toEqual(beforeComplete);
    expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [active])).rowCount).toBe(0);
    await noTerminal(jobs[0]!);
    expect(await call(pool, 'start_attempt', [shard, owner, '1', active])).toMatchObject({ status: 'already_started', jobId: jobs[0] });
    await expect(call(pool, 'release_lease', [shard, owner, '1'])).rejects.toMatchObject({ message: 'ATTEMPT_ACTIVE' });
    await expect(call(pool, 'complete_attempt', [shard, owner, '1', randomUUID()])).rejects.toMatchObject({ message: 'ATTEMPT_MISMATCH' });
    await expect(call(pool, 'complete_attempt', [shard, randomUUID(), '1', active])).rejects.toMatchObject({ message: 'LEASE_NOT_CURRENT' });
    await call(pool, 'complete_attempt', [shard, owner, '1', active]);
    await expect(call(pool, 'start_attempt', [shard, owner, '1', active])).rejects.toMatchObject({ message: 'ATTEMPT_MISMATCH' });
    const next = randomUUID();
    expect(await call(pool, 'start_attempt', [shard, owner, '1', next])).toMatchObject({ jobId: jobs[1], attemptNo: 1 });
    await call(pool, 'complete_attempt', [shard, owner, '1', next]);
    expect(await call(pool, 'start_attempt', [shard, owner, '1', randomUUID()])).toEqual({ status: 'idle' });
    const row = await state(shard);
    expect(row).toMatchObject({ current_job_id: null, active_attempt_id: null, attempt_count: 0 });
    expect(row.progress_seq).toBe((await pool.query('SELECT ingest_seq FROM pghelm.job WHERE job_id=$1', [jobs[1]])).rows[0]?.ingest_seq);
  });

  it('rejects cross-shard tokens and enforces matching job/attempt/shard in terminal records', async () => {
    const firstShard = nextShard++, secondShard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [firstJob] = await publish(firstShard);
    const [secondJob] = await publish(secondShard);
    await call(pool, 'acquire_lease', [firstShard, owner, 5000]);
    await call(pool, 'acquire_lease', [secondShard, owner, 5000]);
    await call(pool, 'start_attempt', [firstShard, owner, '1', token]);
    await expect(call(pool, 'start_attempt', [secondShard, owner, '1', token])).rejects.toMatchObject({ code: 'P0001', message: 'ATTEMPT_MISMATCH' });
    await expect(call(pool, 'complete_attempt', [secondShard, owner, '1', token])).rejects.toMatchObject({ code: 'P0001', message: 'ATTEMPT_MISMATCH' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("INSERT INTO pghelm.attempt_outcome(attempt_id,kind,recorded_at) VALUES($1,'success',clock_timestamp())", [token]);
      await expect(client.query(`INSERT INTO pghelm.terminal(job_id,shard_id,attempt_id,kind,accepted_at)
        VALUES($1,$2,$3,'success',clock_timestamp())`, [secondJob, secondShard, token])).rejects.toMatchObject({ code: '23503' });
    } finally { await client.query('ROLLBACK'); client.release(); }
    await noTerminal(firstJob!);
    await noTerminal(secondJob!);
    expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [token])).rowCount).toBe(0);
    expect(await call(pool, 'complete_attempt', [firstShard, owner, '1', token])).toMatchObject({ status: 'completed', jobId: firstJob });
    const secondToken = randomUUID();
    expect(await call(pool, 'start_attempt', [secondShard, owner, '1', secondToken])).toMatchObject({ jobId: secondJob, attemptNo: 1 });
  });

  it.each(['renew_lease', 'start_attempt', 'complete_attempt'] as const)('%s checks database time after a demonstrated row-lock wait', async name => {
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [job] = await publish(shard);
    await call(pool, 'acquire_lease', [shard, owner, 1200]);
    if (name === 'complete_attempt') await call(pool, 'start_attempt', [shard, owner, '1', token]);
    const held = await pool.connect(), waiting = await pool.connect();
    try {
      await held.query('BEGIN');
      await held.query('SELECT 1 FROM pghelm.shard WHERE shard_id=$1 FOR NO KEY UPDATE', [shard]);
      const result = call(waiting, name, [shard, owner, '1', name === 'renew_lease' ? 5000 : token]).catch(error => error as unknown);
      await blocked(waiting);
      await expiry(shard);
      await held.query('COMMIT');
      expect(await result).toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
      await noTerminal(job!);
    } finally { await held.query('ROLLBACK'); held.release(); waiting.release(); }
  });

  it('rejects an old completion waiting behind an uncommitted takeover, then completes the recovered head', async () => {
    const shard = nextShard++, owner = randomUUID(), replacement = randomUUID();
    const oldToken = randomUUID(), newToken = randomUUID();
    const [job] = await publish(shard);
    await call(pool, 'acquire_lease', [shard, owner, 300]);
    await call(pool, 'start_attempt', [shard, owner, '1', oldToken]);
    await expiry(shard);
    const takeover = await pool.connect(), stale = await pool.connect();
    try {
      await takeover.query('BEGIN');
      expect(await call(takeover, 'acquire_lease', [shard, replacement, 5000]))
        .toMatchObject({ status: 'taken_over', epoch: '2' });
      const completion = call(stale, 'complete_attempt', [shard, owner, '1', oldToken]).catch(error => error as unknown);
      await blocked(stale);
      expect((await state(shard)).epoch).toBe('1');
      await noTerminal(job!);
      await takeover.query('COMMIT');
      expect(await completion).toMatchObject({ code: 'P0001', message: 'LEASE_NOT_CURRENT' });
      await noTerminal(job!);
      expect((await pool.query('SELECT kind FROM pghelm.attempt_outcome WHERE attempt_id=$1', [oldToken])).rows)
        .toEqual([{ kind: 'abandoned' }]);
      expect(await call(pool, 'start_attempt', [shard, replacement, '2', newToken]))
        .toMatchObject({ status: 'started', jobId: job, attemptNo: 2 });
      expect(await call(pool, 'complete_attempt', [shard, replacement, '2', newToken]))
        .toMatchObject({ status: 'completed', jobId: job });
      expect((await pool.query('SELECT attempt_id FROM pghelm.terminal WHERE job_id=$1', [job])).rows)
        .toEqual([{ attempt_id: newToken }]);
    } finally { await takeover.query('ROLLBACK'); takeover.release(); stale.release(); }
  });

  it('allows a valid locked completion to commit after expiry while preventing intervening takeover', async () => {
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [job] = await publish(shard);
    await call(pool, 'acquire_lease', [shard, owner, 500]);
    await call(pool, 'start_attempt', [shard, owner, '1', token]);
    const held = await pool.connect();
    try {
      await held.query('BEGIN');
      expect(await call(held, 'complete_attempt', [shard, owner, '1', token])).toMatchObject({ status: 'completed' });
      await expiry(shard);
      expect(await call(pool, 'acquire_lease', [shard, randomUUID(), 5000])).toEqual({ status: 'unavailable' });
      await noTerminal(job!);
      await held.query('COMMIT');
      expect(await call(pool, 'acquire_lease', [shard, randomUUID(), 5000])).toMatchObject({ status: 'taken_over', epoch: '2' });
      expect((await pool.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=$1', [job])).rows[0]?.n).toBe(1);
    } finally { await held.query('ROLLBACK'); held.release(); }
  });

  it.each(['acquire_lease', 'renew_lease', 'start_attempt', 'complete_attempt'] as const)('actual %s UPDATE permits concurrent dispatcher FK validation', async name => {
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    if (name !== 'acquire_lease') await call(pool, 'acquire_lease', [shard, owner, 5000]);
    if (name === 'start_attempt' || name === 'complete_attempt') await publish(shard);
    if (name === 'complete_attempt') await call(pool, 'start_attempt', [shard, owner, '1', token]);
    const jobs = await publish(shard, 1, false);
    const held = await pool.connect();
    try {
      await held.query('BEGIN');
      await call(held, name, name === 'acquire_lease' ? [shard, owner, 5000]
        : [shard, owner, '1', name === 'renew_lease' ? 5000 : token]);
      expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', accepted: 1 });
      expect((await pool.query('SELECT shard_id FROM pghelm.job WHERE job_id=$1', [jobs[0]])).rows[0]?.shard_id).toBe(shard);
      await held.query('COMMIT');
    } finally { await held.query('ROLLBACK'); held.release(); }
  });

  it('a held real job FK insertion permits lease mutation and a missing shard FK rejects', async () => {
    const shard = nextShard++, held = await pool.connect();
    const insert = `INSERT INTO pghelm.job(job_id,idempotency_scope,idempotency_key,job_type,schema_version,
      shard_count,shard_id,producer_created_at,envelope) VALUES($1::uuid,'fk-test',$1::text,'demo.text',1,64,$2,clock_timestamp(),'{}')`;
    try {
      await held.query('BEGIN');
      await held.query(insert, [randomUUID(), shard]);
      expect(await call(pool, 'acquire_lease', [shard, randomUUID(), 5000])).toMatchObject({ status: 'acquired' });
      await held.query('ROLLBACK');
      // Remove an unused synthetic shard only inside a rolled-back transaction, preserving its valid range.
      await held.query('BEGIN');
      const missing = nextShard++;
      await held.query('DELETE FROM pghelm.shard WHERE shard_id=$1', [missing]);
      await expect(held.query(insert, [randomUUID(), missing])).rejects.toMatchObject({ code: '23503' });
    } finally { await held.query('ROLLBACK'); held.release(); }
  });

  it.each(['acquire_lease', 'start_attempt', 'complete_attempt'] as const)('rolls back all %s state and audit changes on ROLLBACK and backend death', async name => {
    for (const crash of [false, true]) {
      const shard = nextShard++, owner = randomUUID(), token = randomUUID();
      const [job] = await publish(shard);
      if (name !== 'acquire_lease') await call(pool, 'acquire_lease', [shard, owner, 5000]);
      if (name === 'complete_attempt') await call(pool, 'start_attempt', [shard, owner, '1', token]);
      const before = await state(shard);
      const history = (await pool.query('SELECT * FROM pghelm.coordination_event WHERE shard_id=$1', [shard])).rows;
      const held = await pool.connect();
      try {
        await held.query('BEGIN');
        await call(held, name, name === 'acquire_lease' ? [shard, owner, 5000] : [shard, owner, '1', token]);
        if (crash) {
          const pid = (await held.query('SELECT pg_backend_pid() pid')).rows[0]?.pid as number;
          const terminated = once(held, 'error');
          expect((await pool.query('SELECT pg_terminate_backend($1) killed', [pid])).rows[0]?.killed).toBe(true);
          await terminated;
        } else await held.query('ROLLBACK');
      } finally { held.release(crash); }
      expect(await state(shard)).toEqual(before);
      expect((await pool.query('SELECT * FROM pghelm.coordination_event WHERE shard_id=$1', [shard])).rows).toEqual(history);
      expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [token])).rowCount).toBe(0);
      if (name !== 'complete_attempt') expect((await pool.query('SELECT 1 FROM pghelm.attempt WHERE attempt_id=$1', [token])).rowCount).toBe(0);
      await noTerminal(job!);
      expect(await call(pool, name, name === 'acquire_lease' ? [shard, owner, 5000] : [shard, owner, '1', token]))
        .toMatchObject({ status: name === 'acquire_lease' ? 'acquired' : name === 'start_attempt' ? 'started' : 'completed' });
    }
  });

  it.each(['acquire_lease', 'start_attempt', 'complete_attempt'] as const)('reconciles %s after losing the successful COMMIT reply', async name => {
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [job] = await publish(shard);
    if (name !== 'acquire_lease') await call(pool, 'acquire_lease', [shard, owner, 5000]);
    if (name === 'complete_attempt') await call(pool, 'start_attempt', [shard, owner, '1', token]);
    const upstream = new URL(container!.getConnectionUri());
    const proxy = await createCommitResponseLossProxy({ host: upstream.hostname, port: Number(upstream.port) });
    upstream.hostname = '127.0.0.1'; upstream.port = String(proxy.port);
    const client = new Client({ connectionString: upstream.toString(), ssl: false });
    client.on('error', () => undefined);
    const args = name === 'acquire_lease' ? [shard, owner, 5000] : [shard, owner, '1', token];
    try {
      await client.connect(); await client.query('BEGIN'); await call(client, name, args);
      await expect(client.query('COMMIT')).rejects.toThrow();
      await proxy.commitObserved;
      expect(await call(pool, name, args)).toMatchObject({ status: name === 'acquire_lease' ? 'already_owned'
        : name === 'start_attempt' ? 'already_started' : 'already_completed' });
      expect((await pool.query('SELECT count(*)::int n FROM pghelm.coordination_event WHERE shard_id=$1', [shard])).rows[0]?.n).toBe(1);
      expect((await pool.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=$1', [job])).rows[0]?.n).toBe(name === 'acquire_lease' ? 0 : 1);
      expect((await pool.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=$1', [job])).rows[0]?.n).toBe(name === 'complete_attempt' ? 1 : 0);
    } finally { await client.end(); await proxy.close(); }
  });

  it.each(['REPEATABLE READ', 'SERIALIZABLE'])('rejects %s for all five public transitions without changing active work', async isolation => {
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [job] = await publish(shard);
    await call(pool, 'acquire_lease', [shard, owner, 5000]);
    await call(pool, 'start_attempt', [shard, owner, '1', token]);
    const before = await state(shard);
    const client = await pool.connect();
    try {
      for (const name of Object.keys(signatures) as Transition[]) {
        await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
        const args = name === 'acquire_lease' ? [shard, owner, 5000]
          : name === 'renew_lease' ? [shard, owner, '1', 5000]
            : name === 'release_lease' ? [shard, owner, '1'] : [shard, owner, '1', token];
        await expect(call(client, name, args)).rejects.toMatchObject({ code: '25001' });
        await client.query('ROLLBACK');
        expect(await state(shard)).toEqual(before);
      }
      expect((await pool.query('SELECT 1 FROM pghelm.attempt_outcome WHERE attempt_id=$1', [token])).rowCount).toBe(0);
      await noTerminal(job!);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });

  it('rejects invalid inputs; preserves bigint epochs and rolls back overflow', async () => {
    const shard = nextShard++, owner = randomUUID();
    for (const args of [[null, owner, 5000], [shard, null, 5000], [shard, owner, null], [shard, owner, 99], [shard, owner, 60001], [-1, owner, 5000]])
      await expect(call(pool, 'acquire_lease', args)).rejects.toMatchObject({ code: '22023' });
    await expect(call(pool, 'acquire_lease', [999, owner, 5000])).rejects.toMatchObject({ code: 'P0001', message: 'SHARD_NOT_FOUND' });
    for (const [name, args] of [
      ['renew_lease', [shard, owner, null, 5000]], ['renew_lease', [shard, owner, '1', null]],
      ['release_lease', [shard, owner, '0']], ['start_attempt', [shard, owner, '1', null]],
      ['complete_attempt', [shard, owner, '1', null]],
    ] as [Transition, unknown[]][]) await expect(call(pool, name, args)).rejects.toMatchObject({ code: '22023' });
    await pool.query("UPDATE pghelm.shard SET epoch='9007199254740992' WHERE shard_id=$1", [shard]);
    expect(await call(pool, 'acquire_lease', [shard, owner, 5000])).toMatchObject({ epoch: '9007199254740993' });
    await call(pool, 'release_lease', [shard, owner, '9007199254740993']);
    await pool.query("UPDATE pghelm.shard SET epoch='9223372036854775807' WHERE shard_id=$1", [shard]);
    const before = await state(shard);
    const history = (await pool.query('SELECT * FROM pghelm.coordination_event WHERE shard_id=$1 ORDER BY event_id', [shard])).rows;
    await expect(call(pool, 'acquire_lease', [shard, owner, 5000])).rejects.toMatchObject({ code: '22003' });
    expect(await state(shard)).toEqual(before);
    expect((await pool.query('SELECT * FROM pghelm.coordination_event WHERE shard_id=$1 ORDER BY event_id', [shard])).rows).toEqual(history);
  });

  it('uses exact worker grants with an actual restricted login and rejects raw access and search-path spoofing', async () => {
    await pool.query(await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8'));
    await pool.query("CREATE ROLE lease_test_worker LOGIN PASSWORD 'synthetic-test-only' IN ROLE pghelm_worker");
    const url = new URL(container!.getConnectionUri()); url.username = 'lease_test_worker'; url.password = 'synthetic-test-only';
    const worker = new Client({ connectionString: url.toString() });
    await worker.connect();
    const shard = nextShard++, owner = randomUUID(), token = randomUUID();
    const [job] = await publish(shard);
    try {
      expect((await worker.query('SELECT current_user')).rows[0]?.current_user).toBe('lease_test_worker');
      await worker.query('CREATE TEMP TABLE shard(shard_id integer)');
      await worker.query('CREATE TEMP TABLE terminal(job_id uuid)');
      await worker.query('SET search_path=pg_temp,public,pghelm');
      expect(await call(worker, 'acquire_lease', [shard, owner, 5000])).toMatchObject({ status: 'acquired' });
      expect(await call(worker, 'renew_lease', [shard, owner, '1', 5000])).toMatchObject({ status: 'renewed' });
      await call(worker, 'start_attempt', [shard, owner, '1', token]);
      await call(worker, 'complete_attempt', [shard, owner, '1', token]);
      await call(worker, 'release_lease', [shard, owner, '1']);
      expect((await pool.query('SELECT attempt_id FROM pghelm.terminal WHERE job_id=$1', [job])).rows).toEqual([{ attempt_id: token }]);
      expect((await worker.query('SELECT * FROM pg_temp.terminal')).rowCount).toBe(0);
      for (const table of ['shard', 'attempt', 'attempt_outcome', 'terminal', 'coordination_event']) {
        expect((await worker.query(`SELECT 1 FROM pghelm.${table} LIMIT 1`)).rowCount).toBe(1);
        for (const sql of [`INSERT INTO pghelm.${table} DEFAULT VALUES`, `DELETE FROM pghelm.${table} WHERE false`,
          `TRUNCATE pghelm.${table}`]) await expect(worker.query(sql)).rejects.toMatchObject({ code: '42501' });
      }
      await expect(worker.query('UPDATE pghelm.shard SET owner=NULL WHERE shard_id=$1', [shard])).rejects.toMatchObject({ code: '42501' });
      await expect(worker.query('SELECT * FROM pghelm.job LIMIT 1')).rejects.toMatchObject({ code: '42501' });
      await expect(worker.query('SELECT pgque.ack(1::bigint)')).rejects.toMatchObject({ code: '42501' });
      await expect(worker.query("SELECT nextval('pghelm.ingest_seq')")).rejects.toMatchObject({ code: '42501' });
      const functions = (await pool.query(`SELECT p.oid,p.proname,
        has_function_privilege('lease_test_worker',p.oid,'EXECUTE') allowed,
        EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='pghelm'`)).rows;
      for (const fn of functions) {
        expect(fn.public).toBe(false);
        expect(fn.allowed).toBe(Object.hasOwn(signatures, fn.proname) || fn.proname === 'fail_attempt');
      }
      expect(functions.filter(fn => fn.allowed)).toHaveLength(6);
    } finally { await worker.end(); }
  });
});
