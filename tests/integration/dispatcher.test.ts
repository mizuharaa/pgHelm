import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type QueryResult } from 'pg';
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

async function source(maxBatchEvents = 1000) {
  const config = { queue: `s2_${randomUUID().replaceAll('-', '')}`, consumer: 'dispatcher',
    generation: randomUUID(), shardCount: 16, maxBatchEvents, pollMs: 100 };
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

it('deduplicates exact envelopes and quarantines conflicting ID/key reuse within the same batch', async () => {
  const config = await source();
  const job = envelope();
  const values = [JSON.stringify(job), JSON.stringify(Object.fromEntries(Object.entries(job).reverse()), null, 2),
    JSON.stringify({ ...job, payload: { text: 'changed' } }),
    JSON.stringify({ ...job, jobId: randomUUID() }), JSON.stringify({ ...job, idempotencyKey: randomUUID() })];
  const ids = [];
  for (const raw of values) ids.push(await publish(config.queue, raw));
  await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ received: 5, accepted: 1, duplicate: 1, quarantined: 3 });
  const rows = await receipts(config.generation);
  expect(rows.map(r => r.msg_id)).toEqual(ids);
  expect(rows.map(r => r.raw_payload)).toEqual(values);
  expect(rows.map(r => r.disposition)).toEqual(['accepted', 'duplicate', 'quarantined', 'quarantined', 'quarantined']);
});

it('compares exact original numeric values and rejects a schema version rounded by JavaScript', async () => {
  const config = await source();
  const job = envelope();
  const base = JSON.stringify(job).slice(0, -1);
  await publish(config.queue, `${base},"exact":9007199254740992}`);
  await publish(config.queue, `${base},"exact":9007199254740993}`);
  await publish(config.queue, JSON.stringify(envelope()).replace('"schemaVersion":1', '"schemaVersion":1.0000000000000001'));
  await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ accepted: 1, quarantined: 2 });
  expect((await pool.query("SELECT envelope->>'exact' AS exact FROM pghelm.job WHERE job_id=$1", [job.jobId])).rows)
    .toEqual([{ exact: '9007199254740992' }]);
  expect((await receipts(config.generation)).map(r => r.reason)).toEqual([null, 'logical_identity_conflict', 'unsupported_schema_version']);
});

it('durably quarantines malformed, null, unsupported, oversized, deep, and non-jsonb inputs in a mixed batch', async () => {
  const config = await source();
  const base = JSON.stringify(envelope()).slice(0, -1);
  const cases: [string | null, string | null, string][] = [
    ['{broken', 'pghelm.job', 'malformed_json'], [null, 'pghelm.job', 'null_payload'],
    [JSON.stringify(envelope()), null, 'unsupported_event_type'],
    [JSON.stringify(envelope()), 'default', 'unsupported_event_type'],
    [JSON.stringify({ ...envelope(), schemaVersion: 2 }), 'pghelm.job', 'unsupported_envelope'],
    [JSON.stringify({ ...envelope(), createdAt: '0000-01-01T00:00:00Z' }), 'pghelm.job', 'unsupported_envelope'],
    [JSON.stringify({ ...envelope(), idempotencyKey: randomUUID().repeat(90) }), 'pghelm.job', 'unsupported_envelope'],
    [JSON.stringify({ ...envelope(), groupingKey: '界'.repeat(100) }), 'pghelm.job', 'unsupported_envelope'],
    [`${base},"extra":"\\u0000"}`, 'pghelm.job', 'jsonb_conversion_22P05'],
    [`${base},"extra":"\\ud800"}`, 'pghelm.job', 'jsonb_conversion_22P02'],
    [`${base},"extra":1e1000000}`, 'pghelm.job', 'jsonb_conversion_22003'],
    [`${base},"extra":${'['.repeat(100)}0${']'.repeat(100)}}`, 'pghelm.job', 'nesting_too_deep'],
    [JSON.stringify({ ...envelope(), extra: 'x'.repeat(65536) }), 'pghelm.job', 'payload_too_large'],
  ];
  const ids = [];
  for (const [raw, type] of cases) ids.push(await publish(config.queue, raw, type));
  ids.push(await publish(config.queue, JSON.stringify(envelope())));
  await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ received: cases.length + 1, accepted: 1, quarantined: cases.length });
  const rows = await receipts(config.generation);
  expect(rows.map(r => r.msg_id)).toEqual(ids);
  expect(rows.slice(0, -1).map(r => r.reason)).toEqual(cases.map(c => c[2]));
  expect(rows.slice(0, -1).map(r => r.raw_payload)).toEqual(cases.map(c => c[0]));
  expect(rows.slice(0, -1).every(r => r.job_id === null)).toBe(true);
});

async function redeliver(config: Awaited<ReturnType<typeof source>>, id: string, raw: string | null, type: string | null = 'pghelm.job') {
  // Public upstream retry API is used ONLY to inject duplicate source delivery in this test.
  await pool.query(`SELECT pgque.event_retry_raw($1,$2,clock_timestamp(),$3,clock_timestamp(),0,$4,$5,NULL,NULL,NULL,NULL)`,
    [config.queue, config.consumer, id, type, raw]);
  await pool.query('SELECT pgque.maint_retry_events()');
  await tick(config.queue);
}

it('verifies replay of the same source without another receipt, including SQL NULL fields', async () => {
  const config = await source();
  const raw = JSON.stringify(envelope());
  const id = await publish(config.queue, raw);
  const nullId = await publish(config.queue, null, null);
  await tick(config.queue);
  await dispatchOnce(pool, config);
  await redeliver(config, id, raw);
  expect(await dispatchOnce(pool, config)).toMatchObject({ replayed: 1, accepted: 0 });
  await redeliver(config, nullId, null, null);
  expect(await dispatchOnce(pool, config)).toMatchObject({ replayed: 1, quarantined: 0 });
  expect(await receipts(config.generation)).toHaveLength(2);
});

it('rejects changed content at an existing source identity without acknowledging it', async () => {
  const config = await source();
  const raw = JSON.stringify(envelope());
  const id = await publish(config.queue, raw);
  await tick(config.queue);
  await dispatchOnce(pool, config);
  const before = (await pool.query('SELECT last_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows;
  await redeliver(config, id, JSON.stringify(envelope()));
  await expect(dispatchOnce(pool, config)).rejects.toMatchObject({ fatal: true, stage: 'stage' });
  expect((await receipts(config.generation))[0]?.raw_payload).toBe(raw);
  expect((await pool.query('SELECT last_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows).toEqual(before);
});

it('commits empty window advancement before a later nonempty window', async () => {
  const config = await source();
  const emptyTick = await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'idle', received: 0 });
  expect((await pool.query('SELECT last_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows)
    .toEqual([{ last_tick: emptyTick }]);
  await publish(config.queue, JSON.stringify(envelope()));
  await tick(config.queue);
  expect(await dispatchOnce(pool, config)).toMatchObject({ accepted: 1 });
});

it('preserves oversized ticker-outage windows and permits an explicit bounded ceiling increase', async () => {
  const config = await source(2);
  for (let i = 0; i < 3; i++) await publish(config.queue, JSON.stringify(envelope()));
  const before = (await pool.query('SELECT last_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows;
  await tick(config.queue);
  await expect(dispatchOnce(pool, config)).rejects.toMatchObject({ stage: 'receive', sqlstate: '54000', fatal: true });
  expect(await receipts(config.generation)).toHaveLength(0);
  expect((await pool.query('SELECT last_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows).toEqual(before);
  await expect(dispatchOnce(pool, { ...config, maxBatchEvents: 1 })).rejects.toMatchObject({ stage: 'binding' });
  expect(await dispatchOnce(pool, { ...config, maxBatchEvents: 3 })).toMatchObject({ accepted: 3 });
});

it('rejects changed shard configuration, consumer recreation, duplicate bindings and queue incarnation reuse', async () => {
  const config = await source();
  await provisionSource(pool, config);
  await expect(provisionSource(pool, { ...config, shardCount: 32 })).rejects.toThrow();
  await expect(dispatchOnce(pool, { ...config, shardCount: 32 })).rejects.toMatchObject({ stage: 'binding' });
  await expect(provisionSource(pool, { ...config, generation: randomUUID(), consumer: 'second' })).rejects.toThrow(/adopt/);
  await expect(pool.query(`INSERT INTO pghelm.source SELECT $1,queue_name,'second',queue_id,subscription_id+1,
    consumer_id,queue_relation_oid,initial_batch_limit,ticker_max_count,provisioned_at FROM pghelm.source WHERE source_generation=$2`,
  [randomUUID(), config.generation])).rejects.toMatchObject({ code: '23505' });
  await pool.query('SELECT pgque.unsubscribe($1,$2)', [config.queue, config.consumer]);
  await pool.query('SELECT pgque.subscribe($1,$2)', [config.queue, config.consumer]);
  await expect(dispatchOnce(pool, config)).rejects.toMatchObject({ stage: 'binding' });
  await pool.query('SELECT pgque.drop_queue($1,true)', [config.queue]);
  await expect(provisionSource(pool, config)).rejects.toThrow(/BINDING/);
  const fresh = { ...config, generation: randomUUID() };
  await provisionSource(pool, fresh);
  await expect(dispatchOnce(pool, config)).rejects.toMatchObject({ stage: 'binding' });
  expect(await dispatchOnce(pool, fresh)).toMatchObject({ status: 'idle' });
});

it('rechecks identity when a consumer is recreated between preflight and allocation', async () => {
  const config = await source();
  const dedicated = new Pool({ connectionString: container!.getConnectionUri(), max: 1 });
  const client = await dedicated.connect();
  let checks = 0;
  client.query = new Proxy(client.query, { apply(target, self, args: unknown[]) {
    const result = Reflect.apply(target, self, args) as Promise<QueryResult>;
    return result.then(async result => {
      if (String(args[0]).includes('FROM pghelm.source s CROSS JOIN') && ++checks === 1) {
        await pool.query('SELECT pgque.unsubscribe($1,$2)', [config.queue, config.consumer]);
        await pool.query('SELECT pgque.subscribe($1,$2)', [config.queue, config.consumer]);
      }
      return result;
    });
  } });
  client.release();
  try {
    await expect(dispatchOnce(dedicated, config)).rejects.toMatchObject({ stage: 'binding' });
    expect(await receipts(config.generation)).toHaveLength(0);
  } finally { await dedicated.end(); }
});
