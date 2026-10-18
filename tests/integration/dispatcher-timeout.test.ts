import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type QueryResult } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dispatchOnce, provisionSource, publishDemo } from '../../src/dispatcher.js';
import { migrate } from '../../src/migrate.js';

let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 2 });
  await migrate(pool);
});
afterAll(async () => { await pool?.end(); await container?.stop(); });

async function source() {
  const config = { queue: `timeout_${randomUUID().replaceAll('-', '')}`, consumer: 'dispatcher',
    generation: randomUUID(), shardCount: 16, maxBatchEvents: 100, pollMs: 100 };
  await provisionSource(pool, config);
  const [published] = await publishDemo(pool, config, 1);
  await pool.query('SELECT pgque.force_tick($1)', [config.queue]);
  await pool.query('SELECT pgque.ticker($1)', [config.queue]);
  return { config, jobId: published!.jobId };
}
async function cursor(config: Awaited<ReturnType<typeof source>>['config']) {
  return (await pool.query('SELECT last_tick,current_batch,next_tick FROM pgque.get_consumer_info($1,$2)',
    [config.queue, config.consumer])).rows;
}
async function durableCounts(generation: string, jobId: string) {
  return (await pool.query(`SELECT
    (SELECT count(*)::int FROM pghelm.job WHERE job_id=$2) AS jobs,
    (SELECT count(*)::int FROM pghelm.ingress_event WHERE source_generation=$1) AS receipts`,
  [generation, jobId])).rows;
}
function session(timeoutMs: number) {
  return new Pool({ connectionString: container!.getConnectionUri(), max: 1,
    options: `-c transaction_timeout=${timeoutMs} -c statement_timeout=20000 -c idle_in_transaction_session_timeout=30000` });
}

it.each([
  { name: 'shortens an already-active 60s timer to the full 10s dispatch ceiling', initialMs: 60_000,
    preGuardDelaySeconds: 0, delaySeconds: 12, minimumMs: 9000, maximumMs: 11_500 },
  { name: 'preserves the original deadline of an already-active shorter 500ms session timer', initialMs: 500,
    preGuardDelaySeconds: 0.3, delaySeconds: 0.3, minimumMs: 350, maximumMs: 750 },
])('$name and rolls back staged work before a fresh retry', async ({ initialMs, preGuardDelaySeconds, delaySeconds, minimumMs, maximumMs }) => {
  const { config, jobId } = await source();
  const before = await cursor(config);
  const dedicated = session(initialMs);
  const client = await dedicated.connect();
  const query = client.query.bind(client);
  const backendPid = (await query('SELECT pg_backend_pid() AS pid')).rows[0]!.pid as number;
  const backendErrors: string[] = [];
  client.on('error', error => backendErrors.push(error.message));
  let staged = false;
  let preGuardDelayCompleted = preGuardDelaySeconds === 0;
  client.query = new Proxy(client.query, { apply(target, self, args: unknown[]) {
    const result = Reflect.apply(target, self, args) as Promise<QueryResult>;
    return result.then(async result => {
      if (String(args[0]) === 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED' && preGuardDelaySeconds > 0) {
        // Restarting a 500ms timer at the guard would incorrectly let the two 300ms sleeps commit.
        await query('SELECT pg_sleep($1)', [preGuardDelaySeconds]);
        preGuardDelayCompleted = true;
      }
      if (String(args[0]).includes('INSERT INTO pghelm.ingress_event')) {
        staged = true;
        expect(result.rowCount).toBe(1);
        await query('SELECT pg_sleep($1)', [delaySeconds]);
      }
      return result;
    });
  } });
  client.release();
  const started = performance.now();
  let elapsedMs = 0;
  let failure: unknown;
  let outcome: Awaited<ReturnType<typeof dispatchOnce>> | undefined;
  try {
    try { outcome = await dispatchOnce(dedicated, config); }
    catch (error) { failure = error; }
    elapsedMs = Math.round(performance.now() - started);
    expect(preGuardDelayCompleted).toBe(true);
    expect(staged).toBe(true);
    expect(failure).toMatchObject({ sqlstate: '25P04', stage: 'stage' });
    expect(elapsedMs).toBeGreaterThanOrEqual(minimumMs);
    expect(elapsedMs).toBeLessThan(maximumMs);
    expect(await durableCounts(config.generation, jobId)).toEqual([{ jobs: 0, receipts: 0 }]);
    expect(await cursor(config)).toEqual(before);
    // The terminated backend is discarded; a fresh session must recover the same unacknowledged event.
    expect(await dispatchOnce(dedicated, config)).toMatchObject({ status: 'committed', received: 1, accepted: 1 });
    expect(await durableCounts(config.generation, jobId)).toEqual([{ jobs: 1, receipts: 1 }]);
    const fresh = await dedicated.connect();
    try {
      expect((await fresh.query('SELECT pg_backend_pid() AS pid')).rows[0]?.pid).not.toBe(backendPid);
    } finally { fresh.release(); }
    expect((await cursor(config))[0]).toMatchObject({ current_batch: null, next_tick: null });
  } finally {
    console.info('S2_SESSION_TIMEOUT', JSON.stringify({ initialMs, preGuardDelaySeconds, delaySeconds, elapsedMs, staged,
      outcome, failure, backendErrors, durableCounts: await durableCounts(config.generation, jobId) }));
    await dedicated.end();
  }
}, 30_000);

it('restores a 60s session timeout after successful dispatch and reuses that same connection', async () => {
  const { config, jobId } = await source();
  const dedicated = session(60_000);
  try {
    const initial = (await dedicated.query("SELECT pg_backend_pid() AS pid,current_setting('transaction_timeout') AS timeout")).rows[0];
    expect(initial?.timeout).toBe('1min');
    expect(await dispatchOnce(dedicated, config)).toMatchObject({ status: 'committed', accepted: 1 });
    expect((await dedicated.query("SELECT pg_backend_pid() AS pid,current_setting('transaction_timeout') AS timeout")).rows[0])
      .toEqual(initial);
    expect(await dispatchOnce(dedicated, config)).toMatchObject({ status: 'idle', received: 0 });
    expect((await dedicated.query('SHOW transaction_timeout')).rows[0]?.transaction_timeout).toBe('1min');
    expect(await durableCounts(config.generation, jobId)).toEqual([{ jobs: 1, receipts: 1 }]);
  } finally { await dedicated.end(); }
});
