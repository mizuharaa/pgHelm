import { Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';
import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';
import { ROOT_CONTEXT, trace, type Attributes, type Span } from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler, type SpanExporter } from '@opentelemetry/sdk-trace-base';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import type { Pool } from 'pg';

const events = ['dispatch_committed', 'dispatch_failed', 'jobs_dispatched', 'quarantined',
  'attempt_started', 'completed', 'retry_scheduled', 'terminal_failed', 'renewal_failed',
  'stale_completion_rejected', 'lease_acquired', 'lease_takeover', 'watchdog_recovered',
  'watchdog_abandoned', 'watchdog_observation_failed', 'trace_export_failed', 'tick_succeeded', 'tick_failed'] as const;
const stages = ['dispatch_transaction', 'handler'] as const;
const gauges = ['active_jobs', 'concurrency_limit'] as const;
const spanNames = ['dispatcher.receive_stage_ack', 'worker.attempt', 'worker.handler', 'worker.complete',
  'watchdog.recover', 'ticker.tick', 'producer.enqueue', 'monitor.sample'] as const;
export type TelemetryRole = 'dispatcher' | 'worker' | 'watchdog' | 'ticker' | 'monitor' | 'producer';
export type Telemetry = ReturnType<typeof createTelemetry>;

function check(names: readonly string[], name: string, value: number) {
  if (!names.includes(name)) throw new Error('TELEMETRY_NAME');
  if (!Number.isFinite(value) || value < 0) throw new Error('TELEMETRY_VALUE');
}

export function createTelemetry(role: TelemetryRole, options: { traceEndpoint?: string; spanExporter?: SpanExporter; sampleRatio?: number } = {}) {
  if (!['dispatcher', 'worker', 'watchdog', 'ticker', 'monitor', 'producer'].includes(role)) throw new Error('TELEMETRY_ROLE');
  const sampleRatio = options.sampleRatio ?? 0.1;
  if (!Number.isFinite(sampleRatio) || sampleRatio < 0 || sampleRatio > 1) throw new Error('TELEMETRY_SAMPLE_RATIO');
  let exporter = options.spanExporter;
  if (options.traceEndpoint !== undefined) {
    let endpoint: URL;
    try { endpoint = new URL(options.traceEndpoint); } catch { throw new Error('TELEMETRY_ENDPOINT'); }
    if (!['http:', 'https:'].includes(endpoint.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/v1/traces'
      || exporter) throw new Error('TELEMETRY_ENDPOINT');
    exporter = new OTLPTraceExporter({ url: endpoint.href, timeoutMillis: 1000, concurrencyLimit: 1, headers: {} });
  }
  const registry = new Registry();
  registry.setDefaultLabels({ role });
  const counter = new Counter({ name: 'pghelm_events_total', help: 'Observed process events; durable records remain authoritative.',
    labelNames: ['event'], registers: [registry] });
  const duration = new Histogram({ name: 'pghelm_duration_seconds', help: 'Duration between the documented stage boundaries in seconds.',
    labelNames: ['stage'], buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60], registers: [registry] });
  const gauge = new Gauge({ name: 'pghelm_runtime', help: 'Current bounded runtime resource usage and limits.',
    labelNames: ['metric'], registers: [registry] });
  const connections = new Gauge({ name: 'pghelm_pool_connections', help: 'Native pg pool usage and configured capacity.',
    labelNames: ['state'], registers: [registry] });
  const destination = exporter;
  let exporterShutdown: Promise<void> | undefined;
  const stopExporter = () => exporterShutdown ??= Promise.resolve().then(() => destination?.shutdown()).catch(() => {});
  const safeExporter: SpanExporter = {
    export(spans, done) {
      const finish: Parameters<SpanExporter['export']>[1] = result => {
        if (result.code !== 0) counter.inc({ event: 'trace_export_failed' });
        done(result.code === 0 ? result : { code: 1, error: new Error('TELEMETRY_EXPORT_FAILED') });
      };
      try { destination!.export(spans, finish); } catch { finish({ code: 1 }); }
    },
    shutdown: stopExporter,
  };
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': `pghelm-${role}` }),
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(sampleRatio) }),
    spanLimits: { attributeCountLimit: 16, attributeValueLengthLimit: 256, eventCountLimit: 8, linkCountLimit: 8 },
    spanProcessors: exporter ? [new BatchSpanProcessor(safeExporter, {
      maxQueueSize: 512, maxExportBatchSize: 64, scheduledDelayMillis: 1000, exportTimeoutMillis: 1000,
    })] : [],
  });
  const tracer = provider.getTracer('pghelm');
  let server: Server | undefined;
  let listening: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let closed = false;
  const sockets = new Set<Socket>();
  return {
    registry,
    event(name: typeof events[number], count = 1) { check(events, name, count); counter.inc({ event: name }, count); },
    duration(stage: typeof stages[number], seconds: number) { check(stages, stage, seconds); duration.observe({ stage }, seconds); },
    gauge(name: typeof gauges[number], value: number) { check(gauges, name, value); gauge.set({ metric: name }, value); },
    pool(pool: Pool) {
      connections.set({ state: 'total' }, pool.totalCount);
      connections.set({ state: 'idle' }, pool.idleCount);
      connections.set({ state: 'waiting' }, pool.waitingCount);
      connections.set({ state: 'limit' }, pool.options.max ?? 10);
    },
    startSpan(name: typeof spanNames[number], attributes: Attributes = {}, parentTraceparent?: string): Span {
      if (!spanNames.includes(name)) throw new Error('TELEMETRY_NAME');
      let parent = ROOT_CONTEXT;
      const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(parentTraceparent ?? '');
      if (match) {
        const spanContext = { traceId: match[1]!, spanId: match[2]!, traceFlags: parseInt(match[3]!, 16), isRemote: true };
        if (trace.isSpanContextValid(spanContext)) parent = trace.setSpanContext(parent, spanContext);
      }
      return tracer.startSpan(name, { attributes }, parent);
    },
    traceparent(span: Span) {
      const value = span.spanContext();
      return `00-${value.traceId}-${value.spanId}-${(value.traceFlags & 1).toString(16).padStart(2, '0')}`;
    },
    async serve(port: number, onMetrics: () => string = () => '') {
      if (closed) throw new Error('TELEMETRY_CLOSED');
      if (server) throw new Error('TELEMETRY_ALREADY_SERVING');
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('TELEMETRY_PORT');
      server = createServer({ maxHeaderSize: 8192, requestTimeout: 2000, headersTimeout: 2000,
        keepAliveTimeout: 1000, connectionsCheckingInterval: 500 }, (request, response) => {
        if (request.url !== '/metrics') { response.writeHead(404).end(); return; }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return;
        }
        void Promise.resolve().then(async () => {
          const cached = onMetrics();
          const body = `${await registry.metrics()}\n${cached}`;
          response.writeHead(200, { 'Content-Type': registry.contentType, 'Cache-Control': 'no-store' });
          response.end(request.method === 'HEAD' ? undefined : body);
        }).catch(() => { response.writeHead(503).end('METRICS_UNAVAILABLE\n'); });
      });
      server.maxConnections = 16;
      server.maxRequestsPerSocket = 32;
      server.setTimeout(2000, socket => socket.destroy());
      server.on('connection', socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });
      const endpoint = server;
      listening = new Promise<void>((resolve, reject) => {
        const onError = () => { server = undefined; reject(new Error('TELEMETRY_LISTEN_FAILED')); };
        endpoint.once('error', onError);
        endpoint.listen(port, '127.0.0.1', () => { endpoint.removeListener('error', onError); resolve(); });
      });
      await listening;
      return endpoint;
    },
    close() {
      return closing ??= (async () => {
        closed = true;
        // Closing before Node's asynchronous listen finishes can cancel its callback forever.
        await listening?.catch(() => {});
        if (server) {
          const endpoint = server;
          server = undefined;
          const done = new Promise<void>(resolve => endpoint.close(() => resolve()));
          for (const socket of sockets) socket.destroy();
          await done;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([provider.shutdown().catch(() => {}).then(stopExporter),
          new Promise<void>(resolve => { timer = setTimeout(resolve, 1500); })]);
        clearTimeout(timer);
      })();
    },
  };
}
