import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { pino } from 'pino';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionSource } from '../../src/dispatcher.js';
import { acquireLease } from '../../src/leases.js';
import { runWatchdog } from '../../src/watchdog.js';

let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>, watchdog: ReturnType<typeof createPool>;
let watchdogUrl: string;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri(), { max: 3 });
  await migrate(admin);
  await provisionSource(admin, { queue: 'watchdog_observation', consumer: 'dispatch', generation: randomUUID(),
    shardCount: 4, maxBatchEvents: 500, pollMs: 100 });
  await admin.query(await readFile(new URL('../../infra/watchdog-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE watchdog_observation LOGIN PASSWORD 'synthetic_only' IN ROLE pghelm_watchdog");
  const url = new URL(container.getConnectionUri());
  url.username = 'watchdog_observation'; url.password = 'synthetic_only'; watchdogUrl = url.toString();
  watchdog = createPool(watchdogUrl, { max: 2 });
});
afterAll(async () => { await watchdog?.end(); await admin?.end(); await container?.stop(); });

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 7000;
  while (Date.now() < deadline) { if (await check()) return; await delay(15); }
  throw new Error('Expected watchdog progress before deadline');
}

it('recovers later pages when backlog observation stays locked, reports unavailable data, and resumes observations', async () => {
  for (let shard = 0; shard < 4; shard++) {
    expect(await acquireLease(admin, shard, randomUUID(), 200)).toMatchObject({ status: 'acquired' });
  }
  await until(async () => (await admin.query('SELECT bool_and(expires_at<=clock_timestamp()) expired FROM pghelm.shard')).rows[0]?.expired === true);
  const logs: Record<string, unknown>[] = [];
  const logger = pino({ level: 'info' }, { write(line) { logs.push(JSON.parse(line)); } });
  const stop = new AbortController(), blocker = await admin.connect();
  let running: Promise<void> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('LOCK TABLE pghelm.job IN ACCESS EXCLUSIVE MODE');
    running = runWatchdog(watchdog, { databaseUrl: watchdogUrl, poolMax: 2, pageSize: 2, pollMs: 25 }, stop.signal, logger);
    await until(async () => (await admin.query('SELECT count(*)::int n FROM pghelm.shard WHERE owner IS NULL')).rows[0]?.n === 4);
    await until(() => logs.filter(log => log.msg === 'Watchdog observation unavailable').length >= 2);
    const pages = logs.filter(log => log.msg === 'Watchdog page observed');
    expect(pages.slice(0, 2)).toMatchObject([
      { nextCursor: 1, recovered: 2, scanned: 2, observationStatus: 'unavailable', observationSqlstate: '55P03' },
      { nextCursor: 3, recovered: 2, scanned: 2, observationStatus: 'unavailable', observationSqlstate: '55P03' },
    ]);
    for (const page of pages.slice(0, 2)) {
      expect([page.observedShards, page.pendingHeads, page.unownedPendingHeads,
        page.dueRetries, page.exhaustedHeads, page.oldestPendingAgeMs]).toEqual([null, null, null, null, null, null]);
    }
    expect(logs.filter(log => log.msg === 'Watchdog observation unavailable'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ level: 40, sqlstate: '55P03' })]));
    expect(logs.some(log => log.msg === 'Watchdog operation failed')).toBe(false);
    await blocker.query('COMMIT');
    await until(() => logs.some(log => log.msg === 'Watchdog page observed' && log.observationStatus === 'available'));
    expect(logs.find(log => log.msg === 'Watchdog page observed' && log.observationStatus === 'available'))
      .toMatchObject({ observedShards: 2, pendingHeads: 0, recovered: 0 });
    expect((await admin.query("SELECT count(*)::int n FROM pghelm.coordination_event WHERE kind='expired'")).rows[0]?.n).toBe(4);
  } finally {
    stop.abort(); await blocker.query('ROLLBACK'); blocker.release(); await running;
  }
});
