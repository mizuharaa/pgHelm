import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { Pool } from 'pg';
import { createTelemetry } from '../../src/telemetry.js';

describe('bounded process telemetry', () => {
  it('records counters and histogram observations without per-job metric labels', async () => {
    const telemetry = createTelemetry('worker');
    telemetry.event('attempt_started');
    telemetry.event('completed', 2);
    telemetry.duration('handler', 0.025);
    telemetry.gauge('active_jobs', 1);
    const text = await telemetry.registry.metrics();
    expect(text).toContain('pghelm_events_total{event="completed",role="worker"} 2');
    expect(text).toContain('pghelm_duration_seconds_count{role="worker",stage="handler"} 1');
    expect(text).toContain('pghelm_runtime{metric="active_jobs",role="worker"} 1');
    expect(text).not.toContain('job_id');
    await telemetry.close();
  });
  it('rejects arbitrary series, invalid roles and negative or nonfinite observations', async () => {
    expect(() => createTelemetry('job-123' as 'worker')).toThrow('TELEMETRY_ROLE');
    const telemetry = createTelemetry('worker');
    for (const value of [-1, NaN, Infinity]) {
      expect(() => telemetry.event('completed', value)).toThrow('TELEMETRY_VALUE');
      expect(() => telemetry.duration('handler', value)).toThrow('TELEMETRY_VALUE');
      expect(() => telemetry.gauge('active_jobs', value)).toThrow('TELEMETRY_VALUE');
    }
    expect(() => telemetry.event('job-123' as 'completed')).toThrow('TELEMETRY_NAME');
    expect(() => telemetry.duration('job-123' as 'handler', 1)).toThrow('TELEMETRY_NAME');
    expect(() => telemetry.gauge('job-123' as 'active_jobs', 1)).toThrow('TELEMETRY_NAME');
    await telemetry.close();
  });
  it('serves cached metrics on loopback with bounded HTTP and closes open sockets', async () => {
    const telemetry = createTelemetry('monitor');
    const server = await telemetry.serve(0, () => '# TYPE cached_db gauge\ncached_db 7\n');
    const address = server.address() as AddressInfo;
    expect(address.address).toBe('127.0.0.1');
    expect(server.maxConnections).toBe(16);
    const url = `http://127.0.0.1:${address.port}`;
    const response = await fetch(`${url}/metrics`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toContain('cached_db 7');
    const head = await fetch(`${url}/metrics`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await fetch(`${url}/metrics`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${url}/secret`)).status).toBe(404);
    const socket = connect(address.port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write('GET /metrics HTTP/1.1\r\n');
    socket.on('error', () => {}); // A forced close of a partial request can reset TCP on Windows.
    const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
    await telemetry.close();
    await closed;
    expect(server.listening).toBe(false);
    await telemetry.close();
    await expect(telemetry.serve(0)).rejects.toThrow('TELEMETRY_CLOSED');
  });
  it('exports real parent-linked spans, ignores invalid parents and bounds sampling', async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = createTelemetry('worker', { sampleRatio: 1, spanExporter: {
      export: exporter.export.bind(exporter), shutdown: async () => {},
    } });
    const parent = telemetry.startSpan('worker.attempt', { jobId: 'job-123', shardId: 7 });
    const child = telemetry.startSpan('worker.handler', { attemptId: 'attempt-123' }, telemetry.traceparent(parent));
    const unrelated = telemetry.startSpan('worker.handler', {}, '00-00000000000000000000000000000000-0000000000000000-01');
    expect(child.spanContext().traceId).toBe(parent.spanContext().traceId);
    expect(child.spanContext().spanId).not.toBe(parent.spanContext().spanId);
    expect(unrelated.spanContext().traceId).not.toBe(parent.spanContext().traceId);
    child.end(); parent.end(); unrelated.end();
    await telemetry.close();
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(3);
    expect(spans.find(span => span.attributes.attemptId === 'attempt-123')?.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
    expect((await telemetry.registry.metrics())).not.toContain('job-123');
    expect(() => createTelemetry('worker', { sampleRatio: 2 })).toThrow('TELEMETRY_SAMPLE_RATIO');
    const unsampled = createTelemetry('worker', { sampleRatio: 0 });
    expect(unsampled.startSpan('worker.attempt').isRecording()).toBe(false);
    await unsampled.close();
  });
  it('exports OTLP to a local collector and rejects URLs that could expose credentials', async () => {
    for (const traceEndpoint of ['https://remote.example/v1/traces', 'http://u:secret@localhost/v1/traces',
      'http://localhost/v1/traces?token=secret', 'file:///tmp/traces', 'http://localhost/v1/traces#secret']) {
      expect(() => createTelemetry('worker', { traceEndpoint })).toThrow('TELEMETRY_ENDPOINT');
    }
    let received = '';
    const collector = createServer((request, response) => {
      request.setEncoding('utf8');
      request.on('data', chunk => { received += chunk; });
      request.on('end', () => { response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}'); });
    });
    collector.listen(0, '127.0.0.1');
    await once(collector, 'listening');
    const endpoint = `http://127.0.0.1:${(collector.address() as AddressInfo).port}/v1/traces`;
    const telemetry = createTelemetry('producer', { traceEndpoint: endpoint, sampleRatio: 1 });
    const span = telemetry.startSpan('producer.enqueue', { jobId: 'otlp-job' });
    span.end();
    await telemetry.close();
    await new Promise<void>(resolve => collector.close(() => resolve()));
    const payload = JSON.parse(received) as { resourceSpans: unknown[] };
    expect(payload.resourceSpans).toHaveLength(1);
    expect(received).toContain('otlp-job');
  });
  it('contains exporter failures without leaking their messages or waiting for hung shutdown', async () => {
    const output = vi.spyOn(console, 'error').mockImplementation(() => {});
    const telemetry = createTelemetry('worker', { sampleRatio: 1, spanExporter: {
      export(_spans, done) { done({ code: 1, error: new Error('secret-token') }); },
      shutdown: () => new Promise<void>(() => {}),
    } });
    telemetry.startSpan('worker.handler').end();
    telemetry.event('completed');
    const started = performance.now();
    await telemetry.close();
    expect(performance.now() - started).toBeLessThan(2500);
    expect(JSON.stringify(output.mock.calls)).not.toContain('secret-token');
    expect(await telemetry.registry.metrics()).toContain('event="trace_export_failed"');
    output.mockRestore();
  });
  it('reports bounded native pool counts without connecting to PostgreSQL', async () => {
    const telemetry = createTelemetry('worker');
    const pool = new Pool({ max: 2 });
    telemetry.pool(pool);
    const text = await telemetry.registry.metrics();
    expect(text).toContain('pghelm_pool_connections{state="total",role="worker"} 0');
    expect(text).toContain('pghelm_pool_connections{state="idle",role="worker"} 0');
    expect(text).toContain('pghelm_pool_connections{state="waiting",role="worker"} 0');
    expect(text).toContain('pghelm_pool_connections{state="limit",role="worker"} 2');
    await pool.end();
    await telemetry.close();
  });
  it('drops trace overload within the configured queue while job counters remain usable', async () => {
    const batches: number[] = [];
    const waiting: (() => void)[] = [];
    let released = false;
    const telemetry = createTelemetry('worker', { sampleRatio: 1, spanExporter: {
      export(spans, done) {
        batches.push(spans.length);
        if (released) done({ code: 0 }); else waiting.push(() => done({ code: 0 }));
      },
      shutdown: async () => {},
    } });
    for (let n = 0; n < 2000; n++) {
      telemetry.startSpan('worker.handler', { jobId: `job-${n}` }).end();
      telemetry.event('completed');
    }
    await Promise.resolve();
    released = true;
    for (const finish of waiting) finish();
    await telemetry.close();
    expect(batches.every(size => size <= 64)).toBe(true);
    const total = batches.reduce((sum, size) => sum + size, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(576); // 512 queued plus at most one 64-span export in flight.
    expect(await telemetry.registry.metrics()).toContain('event="completed",role="worker"} 2000');
  });
  it('keeps HTTP errors safe, rejects duplicate listeners and recovers from port collisions', async () => {
    const first = createTelemetry('worker');
    const second = createTelemetry('watchdog');
    for (const port of [-1, 65536, NaN, 1.5]) await expect(first.serve(port)).rejects.toThrow('TELEMETRY_PORT');
    const server = await first.serve(0, () => { throw new Error('secret-password'); });
    const port = (server.address() as AddressInfo).port;
    await expect(first.serve(0)).rejects.toThrow('TELEMETRY_ALREADY_SERVING');
    await expect(second.serve(port)).rejects.toThrow('TELEMETRY_LISTEN_FAILED');
    const response = await fetch(`http://127.0.0.1:${port}/metrics`);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('METRICS_UNAVAILABLE\n');
    await second.serve(0);
    await Promise.all([first.close(), second.close()]);
  });
  it('closes safely when shutdown races the asynchronous listener startup', async () => {
    const telemetry = createTelemetry('worker');
    const starting = telemetry.serve(0);
    const closing = telemetry.close();
    const server = await starting;
    await closing;
    expect(server.listening).toBe(false);
  }, 3000);
  it('includes callback-refreshed gauges in the same scrape', async () => {
    const telemetry = createTelemetry('worker');
    let active = 2;
    const server = await telemetry.serve(0, () => {
      telemetry.gauge('active_jobs', active);
      return '';
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/metrics`;
      expect(await (await fetch(url)).text()).toContain('metric="active_jobs",role="worker"} 2');
      active = 0;
      expect(await (await fetch(url)).text()).toContain('metric="active_jobs",role="worker"} 0');
    } finally { await telemetry.close(); }
  });
});
