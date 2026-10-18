import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';

let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 6, statement_timeout: 5000 });
  await migrate(pool);
});
afterAll(async () => { await pool?.end(); await container?.stop(); });

async function source() {
  const config = { queue: `s2_${randomUUID().replaceAll('-', '')}`, consumer: 'dispatcher',
    generation: randomUUID(), shardCount: 16, maxBatchEvents: 1000, pollMs: 100 };
  await provisionSource(pool, config);
  return config;
}
function envelope() {
  return { jobId: randomUUID(), jobType: 'demo.text', schemaVersion: 1,
    idempotencyScope: 'test', idempotencyKey: randomUUID(), createdAt: '2026-10-18T12:00:00.000Z',
    payload: { text: 'synthetic work' } };
}
async function publish(queue: string, raw: string | null, type: string | null = 'pghelm.job') {
  return (await pool.query<{ id: string }>('SELECT pgque.insert_event($1,$2,$3) AS id', [queue, type, raw])).rows[0]!.id;
}
async function tick(queue: string) {
  await pool.query('SELECT pgque.force_tick($1)', [queue]);
  return (await pool.query<{ id: string }>('SELECT pgque.ticker($1) AS id', [queue])).rows[0]!.id;
}
async function receipts(generation: string) {
  return (await pool.query('SELECT msg_id, disposition, job_id, reason, raw_payload FROM pghelm.ingress_event WHERE source_generation=$1 ORDER BY msg_id', [generation])).rows;
}

it('atomically stages a complete batch and restart cannot create duplicate jobs', async () => {
  const config = await source();
  const jobs = [envelope(), envelope(), envelope()];
  const ids = [];
  for (const job of jobs) ids.push(await publish(config.queue, JSON.stringify(job)));
  const tickId = await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', received: 3, accepted: 3 });
  expect((await receipts(config.generation)).map((r) => r.msg_id)).toEqual(ids);
  expect((await pool.query('SELECT job_id FROM pghelm.job WHERE job_id = ANY($1::uuid[])', [jobs.map(j => j.jobId)])).rowCount).toBe(3);
  expect((await pool.query('SELECT last_tick, current_batch FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows)
    .toEqual([{ last_tick: tickId, current_batch: null }]);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'idle', received: 0 });
  expect(await receipts(config.generation)).toHaveLength(3);
});
