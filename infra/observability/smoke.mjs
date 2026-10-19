import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { pino } from 'pino';
import { createPool } from '../../dist/db.js';
import { migrate } from '../../dist/migrate.js';
import { provisionSource, publishDemo, dispatchOnce } from '../../dist/dispatcher.js';
import { runExecutionGroup } from '../../dist/execution.js';
import { runMonitor } from '../../dist/monitor.js';
import { createTelemetry } from '../../dist/telemetry.js';

// Synthetic end-to-end wiring proof; deliberately slow handlers are not a throughput benchmark.
const image = 'postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826';
const options = { traceEndpoint: 'http://127.0.0.1:4318/v1/traces', sampleRatio: 1 };
const logs = [], pools = [], telemetry = [], tasks = [];
const logger = pino({}, { write(line) { logs.push(JSON.parse(line)); } });
const stop = new AbortController();
let container, backgroundError;

function start(task) {
  tasks.push(task);
  void task.catch(error => { backgroundError ??= error; stop.abort(); });
}
async function until(check) {
  const deadline = Date.now() + 55000;
  let lastError;
  while (Date.now() < deadline) {
    if (backgroundError) throw backgroundError;
    try { const value = await check(); if (value) return value; }
    catch (error) { lastError = error; }
    await delay(100);
  }
  throw new Error('SMOKE_OBSERVATION_TIMEOUT', { cause: lastError });
}
async function json(url, grafana = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(3000), headers: grafana
    ? { Authorization: `Basic ${Buffer.from('pghelm:pghelm_local_only').toString('base64')}` } : {} });
  assert.equal(response.status, 200, url);
  return response.json();
}
async function query(expression, expected) {
  return until(async () => {
    const result = await json(`http://127.0.0.1:9090/api/v1/query?query=${encodeURIComponent(expression)}`);
    assert.equal(result.status, 'success');
    const rows = result.data.result;
    return rows.length === 1 && Number(rows[0].value[1]) === expected ? rows : false;
  });
}

try {
  const health = await json('http://127.0.0.1:3001/api/datasources/uid/pghelm-prometheus/health', true);
  assert.equal(health.status, 'OK');
  const dashboard = await json('http://127.0.0.1:3001/api/dashboards/uid/pghelm-overview', true);
  assert.ok(dashboard.dashboard.panels.length >= 16);
  container = await new PostgreSqlContainer(image).withDatabase('pghelm').start();
  const admin = createPool(container.getConnectionUri(), { max: 3 }); pools.push(admin);
  await migrate(admin);
  const source = { queue: 'observability_smoke', consumer: 'dispatch', generation: randomUUID(),
    shardCount: 2, maxBatchEvents: 100, pollMs: 100 };
  await provisionSource(admin, source);
  for (const role of ['worker', 'monitor']) {
    await admin.query(await readFile(new URL(`../${role}-role.sql`, import.meta.url), 'utf8'));
  }
  await admin.query(`CREATE ROLE observation_worker LOGIN PASSWORD 'synthetic_only' IN ROLE pghelm_worker;
    CREATE ROLE observation_monitor LOGIN PASSWORD 'synthetic_only' IN ROLE pghelm_monitor`);
  const url = new URL(container.getConnectionUri());
  url.username = 'observation_worker'; url.password = 'synthetic_only';
  const workerUrl = url.toString(), worker = createPool(workerUrl, { max: 2 }); pools.push(worker);
  url.username = 'observation_monitor';
  const monitor = createPool(url.toString(), { max: 1 }); pools.push(monitor);
  const producerMetrics = createTelemetry('producer', options), dispatchMetrics = createTelemetry('dispatcher', options);
  const workerMetrics = createTelemetry('worker', options), monitorMetrics = createTelemetry('monitor', options);
  telemetry.push(producerMetrics, dispatchMetrics, workerMetrics, monitorMetrics);
  await dispatchMetrics.serve(9464, () => { dispatchMetrics.pool(admin); return ''; });
  await workerMetrics.serve(9465, () => { workerMetrics.pool(worker); return ''; });
  start(runMonitor(monitor, monitorMetrics, stop.signal, 9468, 1000, logger));
  const jobs = await publishDemo(admin, source, 6, producerMetrics);
  await admin.query('SELECT pgque.force_tick($1)', [source.queue]);
  await admin.query('SELECT pgque.ticker($1)', [source.queue]);
  const dispatched = await dispatchOnce(admin, source, dispatchMetrics);
  assert.equal(dispatched.status, 'committed'); assert.equal(dispatched.accepted, 6);
  start(runExecutionGroup(worker, [0, 1].map(shardId => ({ databaseUrl: workerUrl, poolMax: 2, shardId,
    ttlMs: 5000, renewMs: 1000, pollMs: 25, handlerTimeoutMs: 10000 })), 2,
  { 'demo.text': async (_payload, context) => { await delay(250, undefined, { signal: context.signal }); } },
  stop.signal, logger, workerMetrics));
  await until(async () => (await admin.query("SELECT count(*)::int n FROM pghelm.terminal WHERE kind='success'")).rows[0]?.n === 6);
  const outcomes = (await admin.query('SELECT kind,count(*)::int n FROM pghelm.attempt_outcome GROUP BY kind')).rows;
  assert.deepEqual(outcomes, [{ kind: 'success', n: 6 }]);
  const metrics = {
    dispatched: await query('sum(pghelm_events_total{event="jobs_dispatched",role="dispatcher"})', 6),
    completed: await query('sum(pghelm_events_total{event="completed",role="worker"})', 6),
    durableSuccess: await query('pghelm_terminal_jobs{outcome="success"}', 6),
    pending: await query('pghelm_pending_jobs', 0),
    handlerSamples: await query('pghelm_duration_seconds_count{stage="handler",role="worker"}', 6),
    monitorHealthy: await query('pghelm_monitor_collection_success', 1),
  };
  const traced = (await admin.query("SELECT envelope->>'traceparent' parent FROM pghelm.job WHERE job_id=$1", [jobs[0].jobId])).rows[0];
  const traceId = traced.parent.split('-')[1];
  const trace = await until(async () => {
    const result = await json(`http://127.0.0.1:16686/api/traces/${traceId}`);
    const spans = result.data?.[0]?.spans;
    return spans?.some(span => span.operationName === 'worker.complete') ? result.data[0] : false;
  });
  for (const name of ['producer.enqueue', 'dispatcher.receive_stage_ack', 'worker.handler', 'worker.complete']) {
    assert.ok(trace.spans.some(span => span.operationName === name), `Missing trace stage ${name}`);
  }
  const jobSpan = trace.spans.find(span => span.operationName === 'worker.handler'
    && span.tags.some(tag => tag.key === 'job.id' && tag.value === jobs[0].jobId));
  assert.ok(jobSpan, 'Actual published job missing from exported handler span');
  assert.ok(logs.some(log => log.jobId === jobs[0].jobId && log.traceId === traceId), 'Job log lacks matching trace');
  assert.ok(worker.totalCount <= 2); assert.ok(monitor.totalCount <= 1);
  console.log(JSON.stringify({ kind: 'observability-smoke', postgresImage: image, node: process.version,
    publishedJobs: jobs.length, terminalOutcomes: outcomes, configuredWorkerConcurrency: 2,
    workerPoolConnections: worker.totalCount, monitorPoolConnections: monitor.totalCount,
    metrics, traceId, tracedJobId: jobs[0].jobId, exportedSpanNames: [...new Set(trace.spans.map(span => span.operationName))],
    handlerFixtureDelayMs: 250, dashboardPanels: dashboard.dashboard.panels.length,
    grafanaDatasource: health.status, benchmark: false }));
} finally {
  stop.abort();
  const drained = await Promise.allSettled(tasks);
  await Promise.allSettled(telemetry.map(value => value.close()));
  await Promise.allSettled(pools.map(pool => pool.end()));
  await container?.stop();
  const failed = drained.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}
