import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionSource } from '../../src/dispatcher.js';
import { runMonitor } from '../../src/monitor.js';
import { createTelemetry } from '../../src/telemetry.js';

const root = resolve(import.meta.dirname, '../..');
let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>;
let monitorUrl: string;

beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri(), { max: 3 });
  await migrate(admin);
  await provisionSource(admin, { queue: 'monitor', consumer: 'dispatch', generation: randomUUID(),
    shardCount: 1, maxBatchEvents: 500, pollMs: 100 });
  await admin.query(await readFile(resolve(root, 'infra/monitor-role.sql'), 'utf8'));
  await admin.query("CREATE ROLE monitor_runtime LOGIN PASSWORD 'synthetic-monitor-secret' IN ROLE pghelm_monitor");
  const url = new URL(container.getConnectionUri()); url.username = 'monitor_runtime'; url.password = 'synthetic-monitor-secret';
  monitorUrl = url.toString();
});
afterAll(async () => { await admin?.end(); await container?.stop(); });

async function until<T>(check: () => Promise<T | undefined>, timeoutMs = 10000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== undefined) return value;
    await delay(15);
  }
  throw new Error('Monitor observation deadline exceeded');
}
async function unusedPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  return address.port;
}
function environment(port: number): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, MONITOR_DATABASE_URL: monitorUrl, METRICS_PORT: String(port), MONITOR_POLL_MS: '1000' };
  delete env.DATABASE_URL; delete env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT; delete env.OTEL_TRACES_SAMPLE_RATIO;
  return env;
}
function metric(text: string, name: string) {
  const line = text.split('\n').find(line => line.startsWith(`${name} `));
  if (!line) throw new Error(`Missing ${name}`);
  return Number(line.slice(name.length + 1));
}

it('serves cached metrics from the actual monitor CLI through blocked collection, failure, recovery and shutdown', async () => {
  const port = await unusedPort();
  const child = spawn(process.execPath, [resolve(root, 'tests/helpers/monitor-child.mjs')], {
    cwd: root, env: environment(port), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const ready = once(child, 'message');
  let output = '', stderr = '';
  child.stdout!.on('data', data => { output += String(data); });
  child.stderr!.on('data', data => { stderr += String(data); });
  let exitCode: number | null | undefined;
  const exited = new Promise<number | null>((resolveExit, reject) => {
    child.once('error', reject); child.once('exit', code => { exitCode = code; resolveExit(code); });
  });
  const blocker = await admin.connect();
  const scrape = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/metrics`, { signal: AbortSignal.timeout(1500) });
    expect(response.status).toBe(200);
    return response.text();
  };
  try {
    await ready; child.send('go');
    const initial = await until(async () => {
      const text = await scrape().catch(() => undefined);
      return text?.includes('pghelm_monitor_collection_success 1\n') ? text : undefined;
    });
    const lastSuccess = metric(initial, 'pghelm_monitor_last_success_timestamp_seconds');
    expect(metric(initial, 'pghelm_pending_jobs')).toBe(0);
    expect(initial).toContain('pghelm_pool_connections{state="limit",role="monitor"} 1');
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE pghelm.job IN ACCESS EXCLUSIVE MODE');
    const blocked = await until(async () => (await admin.query(`SELECT pid,query_start::text AS started
      FROM pg_stat_activity WHERE usename='monitor_runtime' AND wait_event_type='Lock'`)).rows[0]);
    const cached = await Promise.all(Array.from({ length: 8 }, () => scrape()));
    for (const text of cached) {
      expect(text).toContain('pghelm_monitor_collection_success 1\n');
      expect(metric(text, 'pghelm_pending_jobs')).toBe(0);
    }
    const afterScrapes = (await admin.query(`SELECT pid,query_start::text AS started
      FROM pg_stat_activity WHERE usename='monitor_runtime'`)).rows;
    expect(afterScrapes).toEqual([blocked]);
    const failed = await until(async () => {
      const text = await scrape();
      return metric(text, 'pghelm_monitor_collection_success') === 0 ? text : undefined;
    });
    expect(failed).not.toContain('pghelm_pending_jobs ');
    expect(metric(failed, 'pghelm_monitor_last_success_timestamp_seconds')).toBe(lastSuccess);
    expect(metric(failed, 'pghelm_monitor_failures_total')).toBeGreaterThanOrEqual(1);
    expect(metric(failed, 'pghelm_monitor_snapshot_age_seconds')).toBeGreaterThan(1);
    await blocker.query('ROLLBACK');
    const recovered = await until(async () => {
      const text = await scrape();
      return metric(text, 'pghelm_monitor_collection_success') === 1 ? text : undefined;
    });
    expect(metric(recovered, 'pghelm_pending_jobs')).toBe(0);
    expect(metric(recovered, 'pghelm_monitor_last_success_timestamp_seconds')).toBeGreaterThan(lastSuccess);
    expect(recovered).not.toContain('synthetic-monitor-secret');
    child.send('stop');
    await until(async () => exitCode === undefined ? undefined : true);
    expect(await exited).toBe(0);
    expect(stderr).toBe('');
    expect(output).toContain('Database metrics unavailable');
    expect(output).not.toContain('synthetic-monitor-secret');
    expect((await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename='monitor_runtime'")).rows[0]?.n).toBe(0);
  } finally {
    await blocker.query('ROLLBACK'); blocker.release();
    if (exitCode === undefined) child.kill('SIGKILL');
    await exited;
  }
});

it.each(['administrator', 'missing dedicated URL'])('rejects %s configuration in the actual monitor CLI', async mode => {
  const env = environment(await unusedPort());
  if (mode === 'administrator') env.MONITOR_DATABASE_URL = container!.getConnectionUri();
  else { delete env.MONITOR_DATABASE_URL; env.DATABASE_URL = container!.getConnectionUri(); }
  const failure = await promisify(execFile)(process.execPath, [resolve(root, 'dist/cli.js'), 'monitor'],
    { cwd: root, env, windowsHide: true, timeout: 10000 }).then(() => undefined, error => error as { code: number; stdout: string; stderr: string });
  expect(failure?.code).toBe(1);
  expect(failure?.stdout).toContain(mode === 'administrator' ? 'MONITOR_PRIVILEGES_TOO_BROAD' : 'INVALID_MONITOR_CONFIG');
  expect(failure?.stdout).not.toContain('synthetic-monitor-secret');
  expect(failure?.stderr).toBe('');
});

it('rejects a wider native pool before starting the monitor server', async () => {
  const pool = createPool(monitorUrl, { max: 2 });
  const telemetry = createTelemetry('monitor', { sampleRatio: 0 });
  try {
    await expect(runMonitor(pool, telemetry, new AbortController().signal, 0)).rejects.toThrow('MONITOR_POOL_BOUND');
    expect(pool.totalCount).toBe(0);
  } finally { await telemetry.close(); await pool.end(); }
});
