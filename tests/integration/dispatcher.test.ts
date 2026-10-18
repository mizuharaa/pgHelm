import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool, type QueryResult } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';

let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
const root = resolve(import.meta.dirname, '../..');
beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826').withDatabase('pghelm').start();
  pool = new Pool({ connectionString: container.getConnectionUri(), max: 6, statement_timeout: 5000 });
  await migrate(pool);
});

it('runs compiled CLI provisioning, publication, tick, restart, safe logs and graceful process-role shutdown', async () => {
  const config = { queue: `cli_${randomUUID().replaceAll('-', '')}`, consumer: 'cli_dispatch', generation: randomUUID() };
  const env = { ...process.env, DATABASE_URL: container!.getConnectionUri(), DISPATCH_QUEUE: config.queue,
    DISPATCH_CONSUMER: config.consumer, SOURCE_GENERATION: config.generation, SHARD_COUNT: '16',
    QUEUE_NAME: 'separate_smoke', CONSUMER_NAME: 'separate_consumer', MAX_BATCH_EVENTS: '1000', DISPATCH_POLL_MS: '20' };
  const run = (command: string, extra: NodeJS.ProcessEnv = {}, args: string[] = []) => promisify(execFile)(process.execPath,
    [resolve(root, 'dist/cli.js'), command, ...args], { cwd: root, windowsHide: true, env: { ...env, ...extra } });
  await run('dispatch-init');
  await run('dispatch-init');
  const published = JSON.parse((await run('publish-demo', {}, ['3'])).stdout.trim()).published as { sourceId: string }[];
  expect(published).toHaveLength(3);
  expect(JSON.parse((await run('dispatch-tick')).stdout.trim())).toMatchObject({ ticked: true });
  expect(JSON.parse((await run('dispatch-once')).stdout.trim())).toMatchObject({ accepted: 3 });
  expect(JSON.parse((await run('dispatch-once')).stdout.trim())).toMatchObject({ status: 'idle' });
  expect((await receipts(config.generation)).map(r => r.msg_id)).toEqual(published.map(p => p.sourceId));
  const secret = 'DO_NOT_LOG_SYNTHETIC_SECRET';
  await publish(config.queue, `{${secret}`);
  await run('dispatch-tick');
  const quarantined = await run('dispatch-once');
  expect(quarantined.stdout + quarantined.stderr).not.toContain(secret);
  expect(JSON.parse(quarantined.stdout.trim())).toMatchObject({ quarantined: 1 });
  await expect(run('dispatch-init', { SHARD_COUNT: '32' })).rejects.toMatchObject({
    code: 1, stdout: expect.stringContaining('ENGINE_CONFIG_MISMATCH'),
  });
  await expect(run('dispatch-init', { SOURCE_GENERATION: randomUUID() })).rejects.toMatchObject({
    code: 1, stdout: expect.stringContaining('Existing queue cannot be adopted'),
  });
  const badLogin = new URL(container!.getConnectionUri());
  badLogin.username = secret;
  const failed = await run('publish-demo', { DATABASE_URL: badLogin.toString() }).catch(error => error as { stdout: string; stderr: string; code: number });
  expect(failed).toMatchObject({ code: 1 });
  expect(JSON.parse(failed.stdout.trim())).toMatchObject({ sqlstate: '28P01' });
  expect(failed.stdout + failed.stderr).not.toContain(secret);
  await expect(run('dispatch-once', { SOURCE_GENERATION: randomUUID() })).rejects.toMatchObject({ code: 1 });
  await expect(run('smoke', { QUEUE_NAME: config.queue, DISPATCH_QUEUE: 'other_dispatch' })).rejects.toMatchObject({ code: 1 });
  await expect(run('migrate', { QUEUE_NAME: config.queue, DISPATCH_QUEUE: 'other_dispatch' })).rejects.toMatchObject({ code: 1 });
  await run('publish-demo', {}, ['1']);
  await run('dispatch-tick');
  for (const [command, ready] of [['dispatch', 'Batch handoff committed'], ['ticker', 'Ticker started']] as const) {
    // Windows cannot deliver POSIX SIGTERM; IPC raises the same registered Node signal event.
    const child = spawn(process.execPath, ['--input-type=module', '-e',
      `process.argv[2]='${command}';process.on('message',()=>{process.disconnect();process.emit('SIGTERM')});await import('./dist/cli.js');`],
    { cwd: root, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    const exited = once(child, 'exit');
    let output = '';
    child.stdout!.on('data', chunk => {
      output += String(chunk);
      if (output.includes(ready) && child.connected) child.send('stop');
    });
    const timeout = setTimeout(() => child.kill(), 5000);
    try { expect(await exited).toEqual([0, null]); expect(output).toContain(ready); }
    finally { clearTimeout(timeout); if (child.exitCode === null) child.kill(); }
  }
  expect(await receipts(config.generation)).toHaveLength(5);
  await redeliver({ ...config, shardCount: 16, maxBatchEvents: 1000, pollMs: 100 }, published[0]!.sourceId, secret);
  const conflict = await run('dispatch').catch(error => error as { stdout: string; stderr: string; code: number });
  expect(conflict).toMatchObject({ code: 1 });
  const conflictLogs = conflict.stdout.trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
  expect(conflictLogs).toHaveLength(2);
  expect(conflictLogs.every(log => log.reason === 'SOURCE_CONTENT_CONFLICT' && log.fatal === true)).toBe(true);
  expect(conflictLogs[0]?.halting).toBe(true);
  expect(conflict.stdout + conflict.stderr).not.toContain(secret);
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
  jobs[0]!.createdAt = '2026-10-18T12:00:00.123456Z';
  const ids = [];
  for (const job of jobs) ids.push(await publish(config.queue, JSON.stringify(job)));
  const tickId = await tick(config.queue);
  await expect(dispatchOnce(pool, { ...config, maxBatchEvents: 500 }))
    .rejects.toMatchObject({ reason: 'SOURCE_BINDING_MISMATCH', fatal: true });
  expect((await pool.query('SELECT initial_batch_limit FROM pghelm.source WHERE source_generation=$1',
    [config.generation])).rows[0]?.initial_batch_limit).toBe(1000);
  expect(await dispatchOnce(pool, config)).toMatchObject({ status: 'committed', received: 3, accepted: 3 });
  expect((await receipts(config.generation)).map((r) => r.msg_id)).toEqual(ids);
  expect((await pool.query('SELECT job_id FROM pghelm.job WHERE job_id = ANY($1::uuid[])', [jobs.map(j => j.jobId)])).rowCount).toBe(3);
  expect((await pool.query(`SELECT to_char(producer_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created
    FROM pghelm.job WHERE job_id=$1`, [jobs[0]!.jobId])).rows).toEqual([{ created: jobs[0]!.createdAt }]);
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
    [JSON.stringify({ ...envelope(), createdAt: `2026-10-18T12:00:00.${'1'.repeat(150)}Z` }), 'pghelm.job', 'input_conversion_22007'],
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
  await expect(dispatchOnce(pool, config)).rejects.toMatchObject({ fatal: true, stage: 'stage', reason: 'SOURCE_CONTENT_CONFLICT' });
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

it('preserves timestamp instants under non-ISO DateStyle and ambiguous session zone abbreviations', async () => {
  const config = await source();
  const job = { ...envelope(), createdAt: '2026-10-18T12:00:00.123456Z' };
  await publish(config.queue, JSON.stringify(job));
  await tick(config.queue);
  const observer = await pool.connect();
  let sourceCreated: string;
  try {
    await observer.query('BEGIN');
    sourceCreated = (await observer.query(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS instant
      FROM pgque.receive($1,$2,1000)`, [config.queue, config.consumer])).rows[0]!.instant as string;
  } finally { await observer.query('ROLLBACK'); observer.release(); }
  const nonIso = new Pool({ connectionString: container!.getConnectionUri(), max: 1,
    options: '-c datestyle=SQL,DMY -c timezone=Asia/Kolkata' });
  try {
    expect(await dispatchOnce(nonIso, config)).toMatchObject({ accepted: 1 });
    expect((await pool.query(`SELECT
      to_char(j.producer_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS producer,
      to_char(r.source_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS source
      FROM pghelm.ingress_event r JOIN pghelm.job j USING(job_id) WHERE r.source_generation=$1`, [config.generation])).rows)
      .toEqual([{ producer: job.createdAt, source: sourceCreated }]);
    expect((await nonIso.query('SHOW TimeZone')).rows[0]?.TimeZone).toBe('Asia/Kolkata');
    expect((await nonIso.query('SHOW DateStyle')).rows[0]?.DateStyle).toBe('SQL, DMY');
  } finally { await nonIso.end(); }
});
