import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pino } from 'pino';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource, publishDemo } from '../../src/dispatcher.js';
import { runExecutionGroup } from '../../src/execution.js';
import { createTelemetry } from '../../src/telemetry.js';
import { runTicker } from '../../src/ticker.js';

let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>, worker: ReturnType<typeof createPool>;
let workerUrl: string;
const logger = pino({ level: 'silent' });
const source = { queue: 'telemetry_fixture', consumer: 'dispatch', generation: randomUUID(),
  shardCount: 2, maxBatchEvents: 50, pollMs: 20 };
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826').withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri());
  await migrate(admin); await provisionSource(admin, source);
  await admin.query(await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE observed_worker LOGIN PASSWORD 'synthetic'; GRANT pghelm_worker TO observed_worker");
  const url = new URL(container.getConnectionUri()); url.username = 'observed_worker'; url.password = 'synthetic';
  workerUrl = url.toString(); worker = createPool(workerUrl, { max: 2 });
});
afterAll(async () => { await worker?.end(); await admin?.end(); await container?.stop(); });
async function until(check: () => Promise<boolean>) {
  for (let n = 0; n < 400; n++) { if (await check()) return; await delay(20); }
  throw new Error('Observation deadline');
}
function config(shardId: number) {
  return { shardId, databaseUrl: workerUrl, poolMax: 2, ttlMs: 3000, renewMs: 500, pollMs: 20 };
}
it('bounds two simultaneous handlers and shares valid traces through durable dispatch and completion', async () => {
  const exporter = new InMemorySpanExporter();
  const telemetry = createTelemetry('worker', { spanExporter: exporter, sampleRatio: 1 });
  const producer = telemetry.startSpan('producer.enqueue');
  const traceparent = telemetry.traceparent(producer);
  const jobs: string[] = [];
  for (const shard of [0, 1]) {
    let group = '';
    for (let i = 0; ; i++) {
      group = `group-${i}`;
      if (createHash('sha256').update(group).digest().readUInt32BE(0) % 2 === shard) break;
    }
    for (let i = 0; i < 2; i++) {
      const jobId = randomUUID(); jobs.push(jobId);
      await admin.query("SELECT pgque.send($1,'pghelm.job',$2)", [source.queue, JSON.stringify({ jobId,
        jobType: 'demo.text', schemaVersion: 1, groupingKey: group, idempotencyScope: 'observability',
        idempotencyKey: jobId, createdAt: new Date().toISOString(), traceparent, payload: { text: 'SECRET_PAYLOAD' } })]);
    }
  }
  producer.end();
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
  expect(await dispatchOnce(admin, source, telemetry)).toMatchObject({ accepted: 4 });
  let active = 0, maximum = 0, started = 0;
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const stop = new AbortController();
  const running = runExecutionGroup(worker, [config(0), config(1)], 2, { 'demo.text': async () => {
    active++; started++; maximum = Math.max(maximum, active);
    try { await barrier; } finally { active--; }
  } }, stop.signal, logger, telemetry);
  void running.catch(() => undefined);
  try {
    await until(async () => started === 2);
    await delay(100);
    expect(started).toBe(2); expect(maximum).toBe(2);
    expect(worker.totalCount).toBeLessThanOrEqual(2);
    expect(await telemetry.registry.metrics()).toMatch(/pghelm_runtime\{[^\n]*metric="active_jobs"[^\n]*\} 2/);
    release();
    await until(async () => (await admin.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n === 4);
  } finally { release(); stop.abort(); await running; }
  const metrics = await telemetry.registry.metrics();
  expect(metrics).toMatch(/pghelm_runtime\{[^\n]*metric="active_jobs"[^\n]*\} 0/);
  expect(metrics).not.toContain('SECRET_PAYLOAD');
  for (const job of jobs) expect(metrics).not.toContain(job);
  // Batch processor exports asynchronously; inspect before shutdown resets the in-memory exporter.
  await until(async () => exporter.getFinishedSpans().some(span => span.name === 'worker.complete'));
  const spans = exporter.getFinishedSpans();
  const rootTrace = producer.spanContext().traceId;
  for (const name of ['dispatcher.stage_ack', 'worker.attempt', 'worker.handler', 'worker.complete']) {
    expect(spans.some(span => span.name === name && span.spanContext().traceId === rootTrace)).toBe(true);
  }
  expect(JSON.stringify(spans.map(span => span.attributes))).not.toContain('SECRET_PAYLOAD');
  await telemetry.close();
});
it('rejects excess or duplicate workers before acquiring any shard', async () => {
  const stop = new AbortController();
  await expect(runExecutionGroup(worker, [config(0), config(1)], 1, {}, stop.signal, logger)).rejects.toThrow();
  await expect(runExecutionGroup(worker, [config(0), config(0)], 2, {}, stop.signal, logger)).rejects.toThrow();
  expect((await admin.query('SELECT count(*)::int n FROM pghelm.shard WHERE owner IS NOT NULL')).rows[0].n).toBe(0);
});
it('cancels and drains sibling workers when a shard cannot be acquired', async () => {
  await expect(runExecutionGroup(worker, [config(0), config(2)], 2, {}, new AbortController().signal, logger))
    .rejects.toThrow('SHARD_NOT_FOUND');
  expect((await admin.query('SELECT count(*)::int n FROM pghelm.shard WHERE owner IS NOT NULL')).rows[0].n).toBe(0);
});
it('counts one ticker call independently of its three maintenance calls', async () => {
  const telemetry = createTelemetry('ticker');
  const stop = new AbortController();
  const startSpan = telemetry.startSpan;
  const tasks: unknown[] = [];
  telemetry.startSpan = (name, attributes, parent) => {
    tasks.push(attributes?.['ticker.task']);
    const span = startSpan(name, attributes, parent);
    if (attributes?.['ticker.task'] === 'rotation_step2') {
      const end = span.end.bind(span);
      span.end = () => { end(); stop.abort(); };
    }
    return span;
  };
  try {
    await runTicker(admin, stop.signal, telemetry);
    expect(tasks).toEqual(['ticker', 'maintenance', 'retry', 'rotation_step2']);
    expect(await telemetry.registry.metrics()).toContain('event="tick_succeeded",role="ticker"} 1');
  } finally { await telemetry.close(); }
});
it('producer writes a valid trace context into the durable envelope', async () => {
  const telemetry = createTelemetry('producer', { sampleRatio: 1 });
  try {
    const [job] = await publishDemo(admin, source, 1, telemetry);
    await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
    await admin.query('SELECT pgque.ticker($1)', [source.queue]);
    await dispatchOnce(admin, source);
    const envelope = (await admin.query('SELECT envelope FROM pghelm.job WHERE job_id=$1', [job!.jobId])).rows[0].envelope;
    expect(envelope.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
  } finally { await telemetry.close(); }
});
it('completes real jobs while its trace exporter fails', async () => {
  const telemetry = createTelemetry('worker', { sampleRatio: 1, spanExporter: {
    export(_spans, done) { done({ code: 1, error: new Error('synthetic exporter outage') }); }, shutdown: async () => {},
  } });
  const stop = new AbortController();
  const running = runExecutionGroup(worker, [config(0), config(1)], 2,
    { 'demo.text': async () => { await delay(1200); } }, stop.signal, logger, telemetry);
  void running.catch(() => undefined);
  try {
    await until(async () => (await admin.query('SELECT count(*)::int n FROM pghelm.job j WHERE NOT EXISTS (SELECT 1 FROM pghelm.terminal t WHERE t.job_id=j.job_id)')).rows[0].n === 0);
    await until(async () => (await telemetry.registry.metrics()).includes('event="trace_export_failed",role="worker"}'));
    expect(await telemetry.registry.metrics()).toContain('event="completed",role="worker"} 1');
  } finally { stop.abort(); await running; await telemetry.close(); }
});
