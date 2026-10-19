import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../../src/migrate.js';
import { dispatchOnce, provisionSource } from '../../src/dispatcher.js';
import { acquireLease, startAttempt, completeAttempt, failAttempt } from '../../src/leases.js';

let container: StartedPostgreSqlContainer | undefined;
let admin: Pool;
let monitor: Pool;
const config = { queue: 'metrics', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 1, maxBatchEvents: 500, pollMs: 100 };

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = new Pool({ connectionString: container.getConnectionUri(), max: 3 });
  await migrate(admin);
  await provisionSource(admin, config);
  await admin.query('REVOKE USAGE ON LANGUAGE plpgsql FROM PUBLIC');
  await admin.query(await readFile(new URL('../../infra/monitor-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE metrics_reader LOGIN PASSWORD 'synthetic-only' IN ROLE pghelm_monitor");
  const url = new URL(container.getConnectionUri()); url.username = 'metrics_reader'; url.password = 'synthetic-only';
  monitor = new Pool({ connectionString: url.toString(), max: 1 });
});
afterAll(async () => { await monitor?.end(); await admin?.end(); await container?.stop(); });

function value(text: string, name: string): number {
  const line = text.split('\n').find((line) => line.startsWith(`${name} `));
  if (!line) throw new Error(`Missing metric ${name}`);
  return Number(line.slice(name.length + 1));
}

it('exports empty durable state and separately accounts for storage, WAL and queue health', async () => {
  const { collectDatabaseMetrics, requireMonitorPrivileges } = await import('../../src/database-metrics.js');
  await expect(requireMonitorPrivileges(monitor)).resolves.toBeUndefined();
  const text = await collectDatabaseMetrics(monitor);
  expect(value(text, 'pghelm_pending_jobs')).toBe(0);
  expect(value(text, 'pghelm_oldest_pending_age_seconds')).toBe(0);
  expect(value(text, 'pghelm_active_leases')).toBe(0);
  expect(value(text, 'pghelm_pgque_missing_sources')).toBe(0);
  expect(value(text, 'pghelm_pgque_sources')).toBe(1);
  expect(value(text, 'pghelm_database_wal_bytes')).toBeGreaterThan(0);
  expect(value(text, 'pghelm_database_connections')).toBeGreaterThanOrEqual(2);
  for (const group of ['pgque', 'inbox', 'history', 'coordination']) {
    expect(value(text, `pghelm_database_heap_bytes{group="${group}"}`)).toBeGreaterThanOrEqual(0);
    expect(value(text, `pghelm_database_index_bytes{group="${group}"}`)).toBeGreaterThan(0);
    expect(value(text, `pghelm_database_multixact_age{group="${group}"}`)).toBeGreaterThanOrEqual(0);
  }
  expect(value(text, 'pghelm_enqueue_to_dispatch_seconds_count')).toBe(0);
  expect(text).not.toContain('synthetic-only');
  expect(monitor.totalCount).toBe(1);
});

it('counts real successful failed retried and abandoned work and uses database timestamps for cumulative histograms', async () => {
  const { collectDatabaseMetrics } = await import('../../src/database-metrics.js');
  const jobs = [randomUUID(), randomUUID(), randomUUID()];
  for (const jobId of jobs) {
    await admin.query("SELECT pgque.send($1,'pghelm.job',$2::jsonb)", [config.queue, JSON.stringify({ jobId,
      jobType: 'demo.text', schemaVersion: 1, idempotencyScope: config.generation, idempotencyKey: jobId,
      createdAt: '2000-01-01T00:00:00.000Z', payload: { text: 'must-not-leak' } })]);
  }
  await admin.query("SELECT pgque.send($1,'invalid','secret-quarantine-payload')", [config.queue]);
  await admin.query('SELECT pgque.force_tick($1)', [config.queue]);
  await admin.query('SELECT pgque.ticker($1)', [config.queue]);
  expect(await dispatchOnce(admin, config)).toMatchObject({ accepted: 3, quarantined: 1 });
  const lease = await acquireLease(admin, 0, randomUUID(), 60_000);
  if (lease.status === 'unavailable') throw new Error('Fixture unavailable');
  const first = randomUUID();
  await startAttempt(admin, lease, first);
  await completeAttempt(admin, lease, first);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const id = randomUUID();
    await startAttempt(admin, lease, id);
    const failed = await failAttempt(admin, lease, id, 'HANDLER_ERROR');
    if (failed.status === 'retry_scheduled') await delay(attempt === 1 ? 1050 : 2050);
  }
  await startAttempt(admin, lease, randomUUID());
  await admin.query("UPDATE pghelm.shard SET expires_at=clock_timestamp()-interval '1 millisecond'");
  await admin.query('SELECT pghelm.expire_shard(0)');
  // Known timestamp fixture, not a benchmark: 1s dispatch + 2s start, ignoring producer's deliberately old clock.
  await admin.query("UPDATE pghelm.job SET staged_at=clock_timestamp()-interval '10 seconds'");
  await admin.query("UPDATE pghelm.ingress_event i SET source_created_at=j.staged_at-interval '1 second' FROM pghelm.job j WHERE j.job_id=i.job_id");
  await admin.query("UPDATE pghelm.attempt a SET started_at=j.staged_at+interval '2 seconds' FROM pghelm.job j WHERE j.job_id=a.job_id AND a.attempt_no=1");
  const text = await collectDatabaseMetrics(monitor);
  expect(value(text, 'pghelm_pending_jobs')).toBe(1);
  expect(value(text, 'pghelm_oldest_pending_age_seconds')).toBeGreaterThanOrEqual(10);
  expect(value(text, 'pghelm_active_leases')).toBe(0);
  expect(value(text, 'pghelm_terminal_jobs{outcome="success"}')).toBe(1);
  expect(value(text, 'pghelm_terminal_jobs{outcome="failure"}')).toBe(1);
  expect(value(text, 'pghelm_attempt_outcomes{outcome="failure"}')).toBe(3);
  expect(value(text, 'pghelm_attempt_outcomes{outcome="abandoned"}')).toBe(1);
  expect(value(text, 'pghelm_retry_attempts')).toBe(2);
  expect(value(text, 'pghelm_quarantined_events')).toBe(1);
  expect(value(text, 'pghelm_lease_transitions{transition="expired"}')).toBe(1);
  for (const [metric, sum, lowerBucket, upperBucket] of [
    ['enqueue_to_dispatch', 3, '0.5', '1'], ['dispatch_to_start', 6, '1', '2.5'], ['enqueue_to_start', 9, '2.5', '5'],
  ] as const) {
    expect(value(text, `pghelm_${metric}_seconds_count`)).toBe(3);
    expect(value(text, `pghelm_${metric}_seconds_sum`)).toBe(sum);
    expect(value(text, `pghelm_${metric}_seconds_bucket{le="${lowerBucket}"}`)).toBe(0);
    expect(value(text, `pghelm_${metric}_seconds_bucket{le="${upperBucket}"}`)).toBe(3);
    expect(value(text, `pghelm_${metric}_seconds_bucket{le="+Inf"}`)).toBe(3);
  }
  expect(text).not.toContain('must-not-leak');
  expect(text).not.toContain('secret-quarantine-payload');
  for (const id of jobs) expect(text).not.toContain(id);
  await admin.query("UPDATE pghelm.ingress_event SET source_created_at=source_created_at+interval '20 seconds' WHERE job_id=$1", [jobs[0]]);
  const movedClock = await collectDatabaseMetrics(monitor);
  expect(value(movedClock, 'pghelm_enqueue_to_dispatch_seconds_count')).toBe(2);
  expect(value(movedClock, 'pghelm_enqueue_to_dispatch_seconds_invalid_samples')).toBe(1);
});

it.each([
  ['payload', 'GRANT SELECT(envelope) ON pghelm.job TO metrics_reader', 'REVOKE SELECT(envelope) ON pghelm.job FROM metrics_reader'],
  ['mutation', 'GRANT EXECUTE ON FUNCTION pghelm.expire_shard(integer) TO metrics_reader', 'REVOKE EXECUTE ON FUNCTION pghelm.expire_shard(integer) FROM metrics_reader'],
  ['column write', 'GRANT UPDATE(owner) ON pghelm.shard TO metrics_reader', 'REVOKE UPDATE(owner) ON pghelm.shard FROM metrics_reader'],
  ['inherited write', 'GRANT pghelm_worker TO metrics_reader', 'REVOKE pghelm_worker FROM metrics_reader'],
])('rejects excessive %s permissions before collection', async (_label, grant, revoke) => {
  const { requireMonitorPrivileges } = await import('../../src/database-metrics.js');
  if (_label === 'inherited write') await admin.query(await readFile(new URL('../../infra/worker-role.sql', import.meta.url), 'utf8'));
  await admin.query(grant);
  try { await expect(requireMonitorPrivileges(monitor)).rejects.toThrow('MONITOR_PRIVILEGES_TOO_BROAD'); }
  finally { await admin.query(revoke); }
});

it('rejects administrator credentials and missing observation privileges without exposing payloads', async () => {
  const { requireMonitorPrivileges } = await import('../../src/database-metrics.js');
  await expect(requireMonitorPrivileges(admin)).rejects.toThrow('MONITOR_PRIVILEGES_TOO_BROAD');
  await admin.query('REVOKE SELECT(staged_at) ON pghelm.job FROM pghelm_monitor');
  try { await expect(requireMonitorPrivileges(monitor)).rejects.toThrow('MONITOR_PRIVILEGES_MISSING'); }
  finally { await admin.query('GRANT SELECT(staged_at) ON pghelm.job TO pghelm_monitor'); }
  await expect(monitor.query('SELECT envelope FROM pghelm.job')).rejects.toMatchObject({ code: '42501' });
  await expect(monitor.query('SELECT raw_payload FROM pghelm.ingress_event')).rejects.toMatchObject({ code: '42501' });
  await expect(monitor.query('SELECT pghelm.expire_shard(0)')).rejects.toMatchObject({ code: '42501' });
});

it('bounds a blocked scrape and returns its only connection for the next successful scrape', async () => {
  const { collectDatabaseMetrics } = await import('../../src/database-metrics.js');
  const pendingBefore = value(await collectDatabaseMetrics(monitor), 'pghelm_pending_jobs');
  const blocker = await admin.connect();
  await blocker.query('BEGIN');
  await blocker.query('LOCK TABLE pghelm.job IN ACCESS EXCLUSIVE MODE');
  try { await expect(collectDatabaseMetrics(monitor)).rejects.toMatchObject({ code: '55P03' }); }
  finally { await blocker.query('ROLLBACK'); blocker.release(); }
  expect(value(await collectDatabaseMetrics(monitor), 'pghelm_pending_jobs')).toBe(pendingBefore);
  expect(monitor.totalCount).toBe(1);
  expect(monitor.idleCount).toBe(1);
});

it('preserves a stricter PostgreSQL transaction deadline instead of extending it', async () => {
  const { collectDatabaseMetrics } = await import('../../src/database-metrics.js');
  const url = new URL(container!.getConnectionUri()); url.username = 'metrics_reader'; url.password = 'synthetic-only';
  const strict = new Pool({ connectionString: url.toString(), max: 1, options: '-c transaction_timeout=100ms' });
  const blocker = await admin.connect();
  await blocker.query('BEGIN');
  await blocker.query('LOCK TABLE pghelm.job IN ACCESS EXCLUSIVE MODE');
  try { await expect(collectDatabaseMetrics(strict)).rejects.toMatchObject({ code: '25P04' }); }
  finally { await blocker.query('ROLLBACK'); blocker.release(); await strict.end(); }
});

it('observes valid ownership and ticker pause or missing consumer independently of execution backlog', async () => {
  const { collectDatabaseMetrics } = await import('../../src/database-metrics.js');
  const lease = await acquireLease(admin, 0, randomUUID(), 60_000);
  expect(lease.status).toBe('acquired');
  await admin.query('SELECT pgque.force_tick($1)', [config.queue]);
  await admin.query('SELECT pgque.ticker($1)', [config.queue]);
  await admin.query("SELECT pgque.set_queue_config($1,'ticker_paused','true')", [config.queue]);
  const text = await collectDatabaseMetrics(monitor);
  expect(value(text, 'pghelm_active_leases')).toBe(1);
  expect(value(text, 'pghelm_pgque_paused_tickers')).toBe(1);
  expect(value(text, 'pghelm_pgque_ticker_age_seconds')).toBeGreaterThan(0);
  expect(value(text, 'pghelm_pgque_consumer_lag_seconds')).toBeGreaterThan(0);
  await admin.query('SELECT pgque.unregister_consumer($1,$2)', [config.queue, config.consumer]);
  expect(value(await collectDatabaseMetrics(monitor), 'pghelm_pgque_missing_sources')).toBe(1);
});
