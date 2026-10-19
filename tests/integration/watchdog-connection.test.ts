import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPool } from '../../src/db.js';
import { provisionSource } from '../../src/dispatcher.js';
import { migrate } from '../../src/migrate.js';
import { runWatchdog } from '../../src/watchdog.js';

let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>;
let watchdogUrl: string;
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri());
  await migrate(admin);
  await provisionSource(admin, { queue: 'watchdog_connection', consumer: 'dispatcher', generation: randomUUID(),
    shardCount: 2, maxBatchEvents: 500, pollMs: 100 });
  await admin.query(await readFile(new URL('../../infra/watchdog-role.sql', import.meta.url), 'utf8'));
  await admin.query("CREATE ROLE connection_watchdog LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_watchdog TO connection_watchdog");
  const url = new URL(container.getConnectionUri());
  url.username = 'connection_watchdog'; url.password = 'synthetic_only';
  watchdogUrl = url.toString();
});
afterAll(async () => { await admin?.end(); await container?.stop(); });

it('retries a real stalled PostgreSQL handshake and resumes scans when the connection recovers', async () => {
  const upstream = new URL(watchdogUrl);
  const sockets = new Set<Socket>();
  let forwarding = false;
  let connections = 0;
  const server = createServer(client => {
    connections++;
    sockets.add(client);
    client.on('error', () => client.destroy());
    client.on('close', () => sockets.delete(client));
    // The first real TCP connection accepts startup bytes but deliberately sends no PostgreSQL response.
    if (!forwarding) return;
    const backend = createConnection({ host: upstream.hostname, port: Number(upstream.port) });
    sockets.add(backend);
    backend.on('error', () => { backend.destroy(); client.destroy(); });
    backend.on('close', () => { sockets.delete(backend); client.destroy(); });
    client.on('close', () => backend.destroy());
    client.pipe(backend).pipe(client);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Test proxy did not bind');
  const connectionUrl = new URL(watchdogUrl);
  connectionUrl.hostname = '127.0.0.1'; connectionUrl.port = String(address.port);
  const pool = new Pool({ connectionString: connectionUrl.toString(), max: 1, connectionTimeoutMillis: 250 });
  const stop = new AbortController();
  const logs: Record<string, unknown>[] = [];
  const logger = pino({}, { write(line: string) {
    const log = JSON.parse(line) as Record<string, unknown>;
    logs.push(log);
    if (log.msg === 'Watchdog operation failed') forwarding = true;
    if (log.msg === 'Watchdog page observed') stop.abort();
  } });
  const deadline = setTimeout(() => stop.abort(), 10_000);
  try {
    await runWatchdog(pool, { databaseUrl: connectionUrl.toString(), poolMax: 1, pageSize: 2, pollMs: 20 }, stop.signal, logger);
    expect(connections).toBeGreaterThanOrEqual(2);
    expect(logs.filter(log => log.msg === 'Watchdog operation failed')).toContainEqual(expect.objectContaining({
      stage: 'startup', outcome: 'not_started', transient: true,
    }));
    expect(logs.filter(log => log.msg === 'Watchdog started')).toHaveLength(1);
    expect(logs.filter(log => log.msg === 'Watchdog page observed')).toEqual([expect.objectContaining({ scanned: 2 })]);
  } finally {
    clearTimeout(deadline);
    stop.abort();
    await pool.end();
    const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    for (const socket of sockets) socket.destroy();
    await closed;
  }
});
