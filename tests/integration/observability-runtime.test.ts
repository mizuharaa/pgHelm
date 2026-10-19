import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
const resourceProof: Record<string, unknown> = {};
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826').withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri());
  await migrate(admin); await provisionSource(admin, source);
  await admin.query(await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE observed_worker LOGIN PASSWORD 'synthetic'; GRANT pghelm_worker TO observed_worker");
  const url = new URL(container.getConnectionUri()); url.username = 'observed_worker'; url.password = 'synthetic';
  workerUrl = url.toString(); worker = createPool(workerUrl, { max: 2 });
});
afterAll(async () => {
  await worker?.end(); await admin?.end(); await container?.stop();
  if (Object.keys(resourceProof).length) {
    await mkdir('test-results', { recursive: true });
    await writeFile('test-results/slice-6-resource-bounds.json', JSON.stringify(resourceProof, null, 2));
  }
});
async function until(check: () => Promise<boolean>) {
  for (let n = 0; n < 400; n++) { if (await check()) return; await delay(20); }
  throw new Error('Observation deadline');
}
function config(shardId: number) {
  return { shardId, databaseUrl: workerUrl, poolMax: 2, ttlMs: 3000, renewMs: 500, pollMs: 20 };
}
async function publishJobs(shard: number, count: number, traceparent?: string) {
  let group = '';
  for (let i = 0; ; i++) {
    group = `group-${i}`;
    if (createHash('sha256').update(group).digest().readUInt32BE(0) % 2 === shard) break;
  }
  const jobs: string[] = [];
  for (let i = 0; i < count; i++) {
    const jobId = randomUUID(); jobs.push(jobId);
    await admin.query("SELECT pgque.send($1,'pghelm.job',$2)", [source.queue, JSON.stringify({ jobId,
      jobType: 'demo.text', schemaVersion: 1, groupingKey: group, idempotencyScope: 'observability',
      idempotencyKey: jobId, createdAt: new Date().toISOString(),
      ...(traceparent ? { traceparent } : {}), payload: { text: 'SECRET_PAYLOAD' } })]);
  }
  return jobs;
}
async function tick() {
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
}
async function stageJobs(jobs: string[], telemetry?: ReturnType<typeof createTelemetry>) {
  await tick();
  let accepted = 0;
  await until(async () => {
    accepted += (await dispatchOnce(admin, source, telemetry)).accepted;
    return (await admin.query('SELECT count(*)::int n FROM pghelm.job WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n === jobs.length;
  });
  expect(accepted).toBe(jobs.length);
}
it('bounds two simultaneous handlers and shares valid traces through durable dispatch and completion', async () => {
  const exporter = new InMemorySpanExporter();
  const telemetry = createTelemetry('worker', { spanExporter: exporter, sampleRatio: 1 });
  const producer = telemetry.startSpan('producer.enqueue');
  const traceparent = telemetry.traceparent(producer);
  const jobs: string[] = [];
  const shardByJob = new Map<string, number>();
  for (const shard of [0, 1]) {
    const published = await publishJobs(shard, 20, traceparent);
    jobs.push(...published);
    for (const id of published) shardByJob.set(id, shard);
  }
  producer.end();
  await stageJobs(jobs, telemetry);
  let active = 0, maximum = 0, started = 0;
  const perShard = [0, 0], perShardMaximum = [0, 0];
  const baselineRss = process.memoryUsage().rss;
  let samples = 0, peakPool = 0, peakWaiting = 0, peakRss = baselineRss;
  const sample = () => {
    samples++; peakPool = Math.max(peakPool, worker.totalCount);
    peakWaiting = Math.max(peakWaiting, worker.waitingCount);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  };
  const sampler = setInterval(sample, 5);
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const stop = new AbortController();
  const running = runExecutionGroup(worker, [config(0), config(1)], 2, { 'demo.text': async (_payload, context) => {
    const shard = shardByJob.get(context.jobId)!;
    expect(shard).toBeDefined();
    perShard[shard] = perShard[shard]! + 1;
    perShardMaximum[shard] = Math.max(perShardMaximum[shard]!, perShard[shard]!);
    active++; started++; maximum = Math.max(maximum, active);
    try { await barrier; await delay(20); } finally { active--; perShard[shard]!--; }
  } }, stop.signal, logger, telemetry);
  void running.catch(() => undefined);
  try {
    await until(async () => started === 2);
    const priorExpiry = (await admin.query('SELECT min(expires_at) at FROM pghelm.shard')).rows[0].at as Date;
    const heldAt = performance.now();
    await delay(1200); // Hold both handlers across more than two 500ms renewal intervals.
    const heldMs = performance.now() - heldAt;
    const renewedExpiry = (await admin.query('SELECT min(expires_at) at FROM pghelm.shard')).rows[0].at as Date;
    expect(renewedExpiry.getTime()).toBeGreaterThan(priorExpiry.getTime());
    const backlog = (await admin.query('SELECT count(*)::int n FROM pghelm.job j WHERE job_id=ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM pghelm.terminal t WHERE t.job_id=j.job_id)', [jobs])).rows[0].n;
    expect(backlog).toBe(40);
    expect(started).toBe(2); expect(maximum).toBe(2);
    expect(worker.totalCount).toBeLessThanOrEqual(2);
    expect(await telemetry.registry.metrics()).toMatch(/pghelm_runtime\{[^\n]*metric="active_jobs"[^\n]*\} 2/);
    release();
    await until(async () => (await admin.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n === 40);
    sample();
    expect(started).toBe(40); expect(perShardMaximum).toEqual([1, 1]);
    expect(peakPool).toBeLessThanOrEqual(2); expect(peakWaiting).toBeLessThanOrEqual(4);
    expect(peakRss - baselineRss).toBeLessThan(128 * 1024 * 1024);
    resourceProof.sustainedBacklog = { jobs: 40, shards: 2, handlerDelayMs: 20, heldMs,
      backlogWhileHeld: backlog, globalActivePeak: maximum, perShardActivePeaks: perShardMaximum,
      sampleIntervalMs: 5, samples, poolPeak: peakPool, waitingPeak: peakWaiting,
      rssBaselineBytes: baselineRss, rssPeakBytes: peakRss, rssGrowthLimitBytes: 128 * 1024 * 1024,
      nodeVersion: process.version, note: 'Correctness/resource-bound test, not a throughput benchmark.' };
  } finally { clearInterval(sampler); release(); stop.abort(); await running; }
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
    await stageJobs([job!.jobId]);
    const envelope = (await admin.query('SELECT envelope FROM pghelm.job WHERE job_id=$1', [job!.jobId])).rows[0].envelope;
    expect(envelope.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    const stop = new AbortController();
    const running = runExecutionGroup(worker, [config(0), config(1)], 2,
      { 'demo.text': async () => {} }, stop.signal, logger);
    void running.catch(() => undefined);
    try {
      await until(async () => (await admin.query('SELECT 1 FROM pghelm.terminal WHERE job_id=$1', [job!.jobId])).rowCount === 1);
    } finally { stop.abort(); await running; }
  } finally { await telemetry.close(); }
});
it('completes real jobs while its trace exporter fails', async () => {
  const jobs = await publishJobs(0, 1);
  await stageJobs(jobs);
  const telemetry = createTelemetry('worker', { sampleRatio: 1, spanExporter: {
    export(_spans, done) { done({ code: 1, error: new Error('synthetic exporter outage') }); }, shutdown: async () => {},
  } });
  const stop = new AbortController();
  const running = runExecutionGroup(worker, [config(0), config(1)], 2,
    { 'demo.text': async () => { await delay(1200); } }, stop.signal, logger, telemetry);
  void running.catch(() => undefined);
  try {
    await until(async () => (await admin.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n === 1);
    await until(async () => (await telemetry.registry.metrics()).includes('event="trace_export_failed",role="worker"}'));
    expect(await telemetry.registry.metrics()).toContain('event="completed",role="worker"} 1');
  } finally { stop.abort(); await running; await telemetry.close(); }
});
it('aborts an active cooperative sibling after another handler refuses cancellation', async () => {
  const jobs = [...await publishJobs(0, 1), ...await publishJobs(1, 1)];
  await stageJobs(jobs);
  const telemetry = createTelemetry('worker');
  const stop = new AbortController();
  let started = 0, active = 0, maximum = 0, cooperativeAborted = false;
  const shardActive = [0, 0], shardMaximum = [0, 0];
  let both!: () => void;
  const bothStarted = new Promise<void>(resolve => { both = resolve; });
  let remainingHandler: Promise<void> = Promise.resolve();
  const running = runExecutionGroup(worker,
    [{ ...config(0), handlerTimeoutMs: 30_000 }, { ...config(1), handlerTimeoutMs: 100 }], 2,
    { 'demo.text': async (_payload, context) => {
      const shard = jobs.indexOf(context.jobId);
      expect(shard).toBeGreaterThanOrEqual(0);
      started++; active++; maximum = Math.max(maximum, active);
      shardActive[shard] = shardActive[shard]! + 1;
      shardMaximum[shard] = Math.max(shardMaximum[shard]!, shardActive[shard]!);
      if (started === 2) both();
      try {
        await bothStarted;
        if (shard === 0) {
          if (!context.signal.aborted) await new Promise<void>(resolve => context.signal.addEventListener('abort', () => resolve(), { once: true }));
          cooperativeAborted = context.signal.aborted;
          context.signal.throwIfAborted();
        } else {
          remainingHandler = delay(2000); // Deliberately ignores cancellation to exercise fatal group drain.
          await remainingHandler;
        }
      } finally { active--; shardActive[shard]!--; }
    } }, stop.signal, logger, telemetry);
  void running.catch(() => undefined);
  try {
    await until(async () => started === 2);
    await expect(running).rejects.toThrow('HANDLER_DID_NOT_STOP');
    expect(cooperativeAborted).toBe(true);
    expect(maximum).toBe(2); expect(shardMaximum).toEqual([1, 1]);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n).toBe(0);
    await remainingHandler;
    expect(active).toBe(0);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.terminal WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n).toBe(0);
    expect((await admin.query('SELECT count(*)::int n FROM pghelm.attempt WHERE job_id=ANY($1::uuid[])', [jobs])).rows[0].n).toBe(2);
    expect(await telemetry.registry.metrics()).toMatch(/pghelm_runtime\{[^\n]*metric="active_jobs"[^\n]*\} 0/);
    resourceProof.siblingFailure = { started, cooperativeAborted, globalActivePeak: maximum,
      perShardActivePeaks: shardMaximum, acceptedCompletions: 0, remainingHandlersAfterFixtureDrain: active };
  } finally { stop.abort(); await running.catch(() => undefined); await remainingHandler; await telemetry.close(); }
});
