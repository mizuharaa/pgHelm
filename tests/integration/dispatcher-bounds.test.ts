import { randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type QueryResult } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dispatchOnce, DispatchFailure, provisionSource } from '../../src/dispatcher.js';
import { maxPayloadBytes, validateEnvelope } from '../../src/envelope.js';
import { migrate } from '../../src/migrate.js';
import { readDispatchConfig } from '../../src/config.js';

let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  pool = connection();
  await migrate(pool);
});
afterAll(async () => { await pool?.end(); await container?.stop(); });

function connection() {
  return new Pool({ connectionString: container!.getConnectionUri(), max: 1, statement_timeout: 5000 });
}
async function source(maxBatchEvents = 1000) {
  const config = { queue: `bounds_${randomUUID().replaceAll('-', '')}`, consumer: 'dispatcher',
    generation: randomUUID(), shardCount: 16, maxBatchEvents, pollMs: 100 };
  await provisionSource(pool, config);
  return config;
}
function envelope() {
  return { jobId: randomUUID(), jobType: 'demo.text', schemaVersion: 1,
    idempotencyScope: 'bounds', idempotencyKey: randomUUID(), createdAt: '2026-10-18T12:00:00.000Z',
    payload: { text: '' } };
}
async function tick(queue: string) {
  await pool.query('SELECT pgque.force_tick($1)', [queue]);
  return (await pool.query<{ id: string }>('SELECT pgque.ticker($1) AS id', [queue])).rows[0]!.id;
}
async function cursor(config: Awaited<ReturnType<typeof source>>) {
  return (await pool.query('SELECT last_tick,current_batch FROM pgque.get_consumer_info($1,$2)',
    [config.queue, config.consumer])).rows;
}
async function order(generation: string) {
  return (await pool.query<{ msg_id: string; ingest_seq: string }>(`SELECT r.msg_id,j.ingest_seq
    FROM pghelm.ingress_event r JOIN pghelm.job j USING(job_id)
    WHERE r.source_generation=$1 ORDER BY j.ingest_seq`, [generation])).rows;
}

it.each([
  { payloadKind: 'small-1000', count: 1000, bytes: 320, random: false, mustCommit: false },
  { payloadKind: 'default-small', count: 500, bytes: 320, random: false, mustCommit: true },
  { payloadKind: 'default-4k', count: 500, bytes: 4096, random: true, mustCommit: true },
  { payloadKind: 'compressible', count: 1000, bytes: maxPayloadBytes, random: false, mustCommit: false },
  { payloadKind: 'incompressible', count: 1000, bytes: maxPayloadBytes, random: true, mustCommit: false },
])('characterizes $payloadKind under the 10s ceiling and samples validation XIDs', async ({ payloadKind, count, bytes, random, mustCommit }) => {
  const defaultLimit = readDispatchConfig({ DATABASE_URL: 'postgresql://u:p@localhost/pghelm',
    SOURCE_GENERATION: randomUUID() }).maxBatchEvents;
  const config = await source(mustCommit ? defaultLimit : 1000);
  const job = envelope();
  job.idempotencyScope = config.generation;
  job.idempotencyKey = job.jobId;
  const padding = bytes - Buffer.byteLength(JSON.stringify(job));
  job.payload.text = random ? randomBytes(Math.ceil(padding * 3 / 4)).toString('base64').slice(0, padding)
    : 'x'.repeat(padding);
  const raw = JSON.stringify(job);
  expect(Buffer.byteLength(raw)).toBe(bytes);
  expect(validateEnvelope(raw).reason).toBeUndefined();
  // Equal-length UUID replacement gives unique jobs without 1000 producer network round trips.
  expect((await pool.query(`WITH inputs AS MATERIALIZED (
    SELECT replace($2::text,$3::text,gen_random_uuid()::text) AS raw FROM generate_series(1,$4::int)
    ) SELECT count(pgque.send($1,'pghelm.job',raw))::int AS sent,
      min(octet_length(raw)) AS smallest,max(octet_length(raw)) AS largest FROM inputs`,
  [config.queue, raw, job.jobId, count])).rows).toEqual([{ sent: count, smallest: bytes, largest: bytes }]);
  if (mustCommit) {
    expect(defaultLimit).toBe(count);
    expect((await pool.query('SELECT initial_batch_limit,ticker_max_count FROM pghelm.source WHERE source_generation=$1',
      [config.generation])).rows[0]).toEqual({ initial_batch_limit: 500, ticker_max_count: 250 });
  }
  const lastTick = await tick(config.queue);
  const before = await cursor(config);
  const dedicated = connection();
  const client = await dedicated.connect();
  const query = client.query.bind(client);
  const backendPid = (await query('SELECT pg_backend_pid() AS pid')).rows[0]!.pid as number;
  const timeoutPattern = new RegExp(`\\[${backendPid}\\].*terminating connection due to transaction timeout`);
  const xidSql = `SELECT count(*)::int AS n FROM pg_locks
    WHERE pid=pg_backend_pid() AND locktype='transactionid' AND mode='ExclusiveLock'`;
  // Sample inside a savepoint: RELEASE removes the child's lock even when it allocated an XID.
  try {
    await query('CREATE TEMP TABLE xid_probe(n integer)');
    await query('BEGIN');
    await query('SELECT pg_current_xact_id()');
    expect((await query(xidSql)).rows[0]?.n).toBe(1);
    await query('SAVEPOINT writing_child');
    await query('INSERT INTO xid_probe VALUES(1)');
    expect((await query(xidSql)).rows[0]?.n).toBe(2);
  } catch (error) {
    await query('ROLLBACK'); client.release(); await dedicated.end(); throw error;
  }
  await query('ROLLBACK');
  await query('SELECT pg_stat_force_next_flush()');
  await pool.query('SELECT pg_stat_force_next_flush()');
  const subtransSql = `SELECT blks_hit::float8,blks_read::float8,blks_written::float8,
    blks_zeroed::float8,flushes::float8,truncates::float8 FROM pg_stat_slru WHERE name='subtransaction'`;
  const subtransBefore = (await pool.query<Record<string, number>>(subtransSql)).rows[0]!;
  if (!subtransBefore) { client.release(); await dedicated.end(); throw new Error('Subtrans statistics unavailable'); }
  let subtransDelta: Record<string, number> | undefined;

  const samples: { event: number; xidLocks: number }[] = [];
  const queryErrors: { code: unknown; message: string }[] = [];
  let validations = 0;
  let allocationMs: number | null = null;
  let receiveMs: number | null = null;
  let receivedRows = 0;
  let stagingStarted: number | null = null;
  let stagingFinished: number | null = null;
  let dispatchFinished = 0;
  client.query = new Proxy(client.query, { apply(target, self, args: unknown[]) {
    const sql = String(args[0]);
    const queryStarted = performance.now();
    // Stage time spans the first source lookup through the start of final coverage verification.
    if (sql.startsWith('SELECT raw_payload IS') && stagingStarted === null) stagingStarted = queryStarted;
    if (sql.includes('msg_id=ANY($2::bigint[])')) stagingFinished = queryStarted;
    const result = Reflect.apply(target, self, args) as Promise<QueryResult>;
    return result.then(async result => {
      if (sql.includes('FROM pgque.receive(')) receivedRows = result.rowCount ?? 0;
      if (sql.includes(' AS matches') && [1, 16, 32, 64, 65, 128, 500, 1000].includes(++validations)) {
        samples.push({ event: validations, xidLocks: (await query(xidSql)).rows[0]!.n as number });
      }
      return result;
    }).catch((error: unknown) => {
      queryErrors.push({ code: error instanceof Error && 'code' in error ? error.code : null, message: String(error) });
      throw error;
    }).finally(() => {
      if (sql.includes('FROM pgque.next_batch_info(')) allocationMs = Math.round(performance.now() - queryStarted);
      if (sql.includes('FROM pgque.receive(')) receiveMs = Math.round(performance.now() - queryStarted);
    });
  } });
  client.release();
  const logs = await container!.logs();
  let serverLog = '';
  logs.on('data', (chunk: Buffer) => { serverLog += chunk.toString(); });
  const rssBefore = process.memoryUsage().rss;
  let sampledPeakRss = rssBefore;
  const sampler = setInterval(() => { sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss); }, 10);
  const started = performance.now();
  let elapsedMs = 0;
  let outcome = 'unclassified_failure';
  try {
    try {
      const result = await dispatchOnce(dedicated, config);
      dispatchFinished = performance.now();
      elapsedMs = Math.round(dispatchFinished - started);
      expect(result).toMatchObject({ status: 'committed', received: count, accepted: count });
      expect(await cursor(config)).toEqual([{ last_tick: lastTick, current_batch: null }]);
      expect(await order(config.generation)).toHaveLength(count);
      expect(validations).toBe(count);
      const flushClient = await dedicated.connect();
      try { await flushClient.query('SELECT pg_stat_force_next_flush()'); }
      finally { flushClient.release(); }
      outcome = 'committed';
    } catch (error) {
      dispatchFinished = performance.now();
      elapsedMs = Math.round(dispatchFinished - started);
      // The approved maximum is a safety bound, not a claim that every machine can finish in 10s.
      expect(error).toBeInstanceOf(DispatchFailure);
      expect(await cursor(config)).toEqual(before);
      expect(await order(config.generation)).toHaveLength(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM pghelm.ingress_event WHERE source_generation=$1',
        [config.generation])).rows[0]?.n).toBe(0);
      expect((await pool.query('SELECT count(*)::int AS n FROM pghelm.job WHERE idempotency_scope=$1',
        [config.generation])).rows[0]?.n).toBe(0);
      expect(serverLog).toMatch(timeoutPattern);
      expect(['25P04', 'XX000']).toContain((error as DispatchFailure).sqlstate);
      outcome = `server_verified_transaction_timeout_atomic_rollback_${(error as DispatchFailure).sqlstate}`;
      expect(mustCommit, 'This smaller batch must commit within the unchanged budget').toBe(false);
    }
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every(sample => sample.xidLocks === 1)).toBe(true);
    if (mustCommit) expect(samples.map(sample => sample.event)).toEqual(expect.arrayContaining(
      [64, 65, 128, 500, 1000].filter(event => event <= count)));
    if (mustCommit) expect(elapsedMs, 'Default batch must leave at least 40% of the 10s ceiling on the test host').toBeLessThan(6000);
  } finally {
    clearInterval(sampler);
    logs.destroy();
    sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss);
    const subtransAfter = (await pool.query<Record<string, number>>(subtransSql)).rows[0]!;
    subtransDelta = Object.fromEntries(Object.keys(subtransBefore).map(key => [key, subtransAfter[key]! - subtransBefore[key]!]));
    console.info('S2_MAX_BATCH', JSON.stringify({ payloadKind, outcome, inputEvents: count, bytesPerPayload: bytes,
      elapsedMs, allocationMs, receiveMs, receivedRows,
      stagingMs: stagingStarted === null ? null : Math.round((stagingFinished ?? dispatchFinished) - stagingStarted),
      rssBefore, sampledPeakRss, validations, samples, subtransBefore, subtransAfter, subtransDelta, queryErrors,
      serverTimeoutObserved: timeoutPattern.test(serverLog) }));
    await dedicated.end();
  }
  expect(subtransDelta).toMatchObject({ blks_read: 0, blks_written: 0 });
}, 60_000);

it('uses CACHE 1 NO CYCLE across alternating connections, rollback gaps, and reconnects', async () => {
  expect((await pool.query(`SELECT cache_size,cycle FROM pg_sequences
    WHERE schemaname='pghelm' AND sequencename='ingest_seq'`)).rows).toEqual([{ cache_size: '1', cycle: false }]);
  const config = await source();
  let first = connection();
  const second = connection();
  const publish = async () => {
    await pool.query("SELECT pgque.send($1,'pghelm.job',$2::text)", [config.queue, JSON.stringify(envelope())]);
    await tick(config.queue);
  };
  try {
    const firstPid = (await first.query('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    await publish();
    expect(await dispatchOnce(first, config)).toMatchObject({ accepted: 1 });
    const a = BigInt((await order(config.generation))[0]!.ingest_seq);
    const client = await second.connect();
    const original = client.query;
    const query = original.bind(client);
    let rolledBackSequence: bigint | undefined;
    client.query = new Proxy(original, { apply(target, self, args: unknown[]) {
      if (String(args[0]).startsWith('SELECT pgque.ack(')) return (async () => {
        rolledBackSequence = BigInt((await query('SELECT max(ingest_seq)::text AS seq FROM pghelm.job')).rows[0]!.seq);
        throw new Error('TEST_ROLLBACK_BEFORE_ACK');
      })();
      return Reflect.apply(target, self, args);
    } });
    client.release();
    await publish();
    await expect(dispatchOnce(second, config)).rejects.toMatchObject({ stage: 'ack' });
    expect(rolledBackSequence).toBe(a + 1n);
    expect(await order(config.generation)).toHaveLength(1);
    client.query = original;
    expect(await dispatchOnce(first, config)).toMatchObject({ accepted: 1 });
    expect(BigInt((await order(config.generation))[1]!.ingest_seq)).toBe(a + 2n);
    await publish();
    expect(await dispatchOnce(second, config)).toMatchObject({ accepted: 1 });
    expect(BigInt((await order(config.generation))[2]!.ingest_seq)).toBe(a + 3n);
    await first.end();
    first = connection();
    expect((await first.query('SELECT pg_backend_pid() AS pid')).rows[0]!.pid).not.toBe(firstPid);
    await publish();
    expect(await dispatchOnce(first, config)).toMatchObject({ accepted: 1 });
    expect((await order(config.generation)).map(row => BigInt(row.ingest_seq))).toEqual([a, a + 2n, a + 3n, a + 4n]);
  } finally { await first.end(); await second.end(); }
});

it('ingests a lower source ID committed later and orders jobs by actual durable dispatch', async () => {
  const config = await source();
  const slow = connection();
  const client = await slow.connect();
  try {
    await client.query('BEGIN');
    const lower = (await client.query("SELECT pgque.send($1,'pghelm.job',$2::text) AS id",
      [config.queue, JSON.stringify(envelope())])).rows[0]!.id as string;
    const higher = (await pool.query("SELECT pgque.send($1,'pghelm.job',$2::text) AS id",
      [config.queue, JSON.stringify(envelope())])).rows[0]!.id as string;
    expect(BigInt(lower)).toBeLessThan(BigInt(higher));
    await tick(config.queue);
    expect(await dispatchOnce(pool, config)).toMatchObject({ accepted: 1 });
    expect((await order(config.generation)).map(row => row.msg_id)).toEqual([higher]);
    await client.query('COMMIT');
    await tick(config.queue);
    expect(await dispatchOnce(pool, config)).toMatchObject({ accepted: 1 });
    const rows = await order(config.generation);
    expect(rows.map(row => row.msg_id)).toEqual([higher, lower]);
    expect(BigInt(rows[0]!.ingest_seq)).toBeLessThan(BigInt(rows[1]!.ingest_seq));
    expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'idle' });
  } finally { await client.query('ROLLBACK'); client.release(); await slow.end(); }
});

it('dispatches under a restricted role while denying mutation, source insertion, and queue production', async () => {
  const config = await source();
  const job = envelope();
  await pool.query("SELECT pgque.send($1,'pghelm.job',$2::text)", [config.queue, JSON.stringify(job)]);
  await tick(config.queue);
  await pool.query(`CREATE ROLE bounds_dispatcher;
    GRANT pgque_reader TO bounds_dispatcher;
    GRANT USAGE ON SCHEMA pghelm TO bounds_dispatcher;
    GRANT SELECT ON pghelm.source,pghelm.engine TO bounds_dispatcher;
    GRANT SELECT,INSERT ON pghelm.job,pghelm.ingress_event TO bounds_dispatcher;
    GRANT USAGE ON SEQUENCE pghelm.ingest_seq TO bounds_dispatcher`);
  const restricted = connection();
  try {
    await restricted.query('SET ROLE bounds_dispatcher');
    expect((await restricted.query('SELECT current_user AS role')).rows[0]?.role).toBe('bounds_dispatcher');
    expect(await dispatchOnce(restricted, config)).toMatchObject({ status: 'committed', accepted: 1 });
    expect(await order(config.generation)).toHaveLength(1);
    // Keep the role on one session; pool.query discards errored clients and would reconnect as admin.
    const client = await restricted.connect();
    try {
      expect((await client.query('SELECT current_user AS role')).rows[0]?.role).toBe('bounds_dispatcher');
      await expect(client.query('UPDATE pghelm.job SET envelope=envelope WHERE job_id=$1', [job.jobId]))
        .rejects.toMatchObject({ code: '42501' });
      await expect(client.query('DELETE FROM pghelm.ingress_event WHERE source_generation=$1', [config.generation]))
        .rejects.toMatchObject({ code: '42501' });
      await expect(client.query('INSERT INTO pghelm.source SELECT * FROM pghelm.source'))
        .rejects.toMatchObject({ code: '42501' });
      await expect(client.query("SELECT pgque.send($1,'pghelm.job',$2::text)", [config.queue, JSON.stringify(envelope())]))
        .rejects.toMatchObject({ code: '42501' });
    } finally { client.release(); }
    expect(await order(config.generation)).toHaveLength(1);
  } finally { await restricted.end(); }
});

it('rejects invalid UTF-8 at the producer boundary without an event or durable receipt', async () => {
  const config = await source();
  await expect(pool.query("SELECT pgque.send($1,'pghelm.job',$2::text)", [config.queue, Buffer.from([0xc3, 0x28])]))
    .rejects.toMatchObject({ code: '22021' });
  const lastTick = await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'idle', received: 0 });
  expect(await cursor(config)).toEqual([{ last_tick: lastTick, current_batch: null }]);
  expect(await order(config.generation)).toHaveLength(0);
  expect((await pool.query('SELECT count(*)::int AS n FROM pghelm.ingress_event WHERE source_generation=$1',
    [config.generation])).rows[0]?.n).toBe(0);
});
