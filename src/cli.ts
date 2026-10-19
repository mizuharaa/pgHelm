import { pino } from 'pino';
import { readConfig, readDispatchConfig, readWorkerConfig, readWorkerGroup, readWatchdogConfig, validateLocalDatabaseUrl } from './config.js';
import { createPool, transaction } from './db.js';
import { migrate } from './migrate.js';
import { requireConsumer, runTicker, schedulerCall } from './ticker.js';
import { requireSmokeQueue, smoke } from './smoke.js';
import { DispatchFailure, dispatchOnce, provisionSource, publishDemo, requireSource, runDispatcher } from './dispatcher.js';
import { runLeaseWorker } from './worker.js';
import { runExecutionGroup } from './execution.js';
import { demoHandlers } from './handlers.js';
import { runWatchdog } from './watchdog.js';
import { createTelemetry, type TelemetryRole } from './telemetry.js';
import { runMonitor } from './monitor.js';
import type { Pool } from 'pg';

const logger = pino();
async function processTelemetry(role: TelemetryRole, pool: Pool, serve = true) {
  if (serve && !process.env.METRICS_PORT && !process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) return undefined;
  const telemetry = createTelemetry(role, {
    ...(process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ? { traceEndpoint: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT } : {}),
    sampleRatio: Number(process.env.OTEL_TRACES_SAMPLE_RATIO ?? 0.1),
  });
  try {
    if (serve && process.env.METRICS_PORT) {
      telemetry.pool(pool);
      await telemetry.serve(Number(process.env.METRICS_PORT), () => { telemetry.pool(pool); return ''; });
    }
    return telemetry;
  } catch (error) { await telemetry.close(); throw error; }
}
async function main() {
  const command = process.argv[2];
  if (command === 'monitor') {
    if (!process.env.MONITOR_DATABASE_URL || !process.env.METRICS_PORT) throw new Error('INVALID_MONITOR_CONFIG');
    const pool = createPool(validateLocalDatabaseUrl(process.env.MONITOR_DATABASE_URL), { max: 1 });
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    let telemetry: Awaited<ReturnType<typeof processTelemetry>>;
    try {
      telemetry = await processTelemetry('monitor', pool, false);
      await runMonitor(pool, telemetry!, controller.signal, Number(process.env.METRICS_PORT),
        Number(process.env.MONITOR_POLL_MS ?? 10_000), logger);
    } finally {
      process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
      await telemetry?.close(); await pool.end();
    }
    return;
  }
  if (command === 'watchdog') {
    const config = readWatchdogConfig();
    const pool = createPool(config.databaseUrl, { max: config.poolMax });
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let telemetry: Awaited<ReturnType<typeof processTelemetry>>;
    try {
      telemetry = await processTelemetry('watchdog', pool);
      await runWatchdog(pool, config, controller.signal, logger, telemetry);
    }
    finally {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      await telemetry?.close(); await pool.end();
    }
    return;
  }
  if (command === 'lease-worker' || command === 'worker') {
    const group = command === 'worker' ? readWorkerGroup(process.argv[3]) : undefined;
    const config = group?.workers[0] ?? readWorkerConfig(process.argv[3]);
    const pool = createPool(config.databaseUrl, { max: config.poolMax });
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let telemetry: Awaited<ReturnType<typeof processTelemetry>>;
    try {
      telemetry = await processTelemetry('worker', pool);
      if (command === 'lease-worker') await runLeaseWorker(pool, config, controller.signal, logger);
      else await runExecutionGroup(pool, group!.workers.map(worker => ({ ...worker,
        pollMs: Number(process.env.WORKER_POLL_MS ?? 100),
        handlerTimeoutMs: Number(process.env.HANDLER_TIMEOUT_MS ?? 30_000),
      })), group!.concurrency, demoHandlers, controller.signal, logger, telemetry);
    }
    finally {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      await telemetry?.close(); await pool.end();
    }
    return;
  }
  if (!['migrate', 'ticker', 'smoke', 'dispatch-init', 'dispatch-once', 'dispatch', 'dispatch-tick', 'publish-demo'].includes(command ?? '')) {
    throw new Error('Unknown command');
  }
  const config = readConfig();
  const pool = createPool(config.databaseUrl, { max: config.poolMax });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let telemetry: Awaited<ReturnType<typeof processTelemetry>>;
  try {
    if (command === 'dispatch' || command === 'dispatch-once') telemetry = await processTelemetry('dispatcher', pool);
    else if (command === 'publish-demo') telemetry = await processTelemetry('producer', pool);
    else if (command === 'ticker') telemetry = await processTelemetry('ticker', pool);
    if (command === 'migrate') {
      await migrate(pool);
      // Subscribe only for a new queue; an existing queue with a missing cursor must fail closed.
      await transaction(pool, async (client) => {
        await client.query("SET LOCAL lock_timeout = '15s'");
        await client.query("SET LOCAL statement_timeout = '30s'");
        await client.query('SELECT pg_advisory_xact_lock(1346848837, 1)');
        await requireSmokeQueue(client, config.queue);
        const created = await client.query<{ created: number }>('SELECT pgque.create_queue($1) AS created', [config.queue]);
        if (created.rows[0]?.created === 1) {
          await client.query('SELECT pgque.subscribe($1, $2)', [config.queue, config.consumer]);
        } else {
          const existing = await client.query('SELECT 1 FROM pgque.get_consumer_info($1, $2)', [config.queue, config.consumer]);
          if (existing.rowCount !== 1) throw new Error('Existing queue has no expected consumer; refusing automatic cursor recreation');
        }
      });
      logger.info('Migrations verified; local queue and consumer provisioned');
    } else if (command === 'dispatch-init') {
      const dispatch = readDispatchConfig();
      await migrate(pool);
      await provisionSource(pool, dispatch);
      logger.info({ generation: dispatch.generation, queue: dispatch.queue }, 'Dispatch source provisioned');
    } else if (command?.startsWith('dispatch') || command === 'publish-demo') {
      const dispatch = readDispatchConfig();
      if (command === 'dispatch-once') logger.info(await dispatchOnce(pool, dispatch, telemetry), 'Dispatch transaction finished');
      else if (command === 'dispatch') await runDispatcher(pool, dispatch, controller.signal, logger, telemetry);
      else if (command === 'publish-demo') logger.info({ published: await publishDemo(pool, dispatch, Number(process.argv[3] ?? 3), telemetry) }, 'Demo producer committed');
      else {
        await transaction(pool, client => requireSource(client, dispatch));
        const forced = await schedulerCall(pool, 'SELECT pgque.force_tick($1)', [dispatch.queue]);
        const ticked = forced && await schedulerCall(pool, 'SELECT pgque.ticker($1)', [dispatch.queue]);
        const tick = await pool.query('SELECT max(tick_id)::text AS tick FROM pgque.tick t JOIN pgque.queue q ON q.queue_id=t.tick_queue WHERE q.queue_name=$1', [dispatch.queue]);
        logger.info({ ticked, tick: tick.rows[0]?.tick }, ticked ? 'Dispatch queue ticked' : 'Scheduler busy; retry tick');
      }
    } else if (command === 'smoke') {
      logger.info(await smoke(pool, config.queue, config.consumer), 'Smoke publish/receive/ack committed');
    } else {
      if (process.env.SOURCE_GENERATION) await transaction(pool, client => requireSource(client, readDispatchConfig()));
      else await requireConsumer(pool, config.queue, config.consumer);
      logger.info('Ticker started');
      await runTicker(pool, controller.signal, telemetry);
      logger.info('Ticker drained');
    }
  } finally {
    controller.abort();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await telemetry?.close(); await pool.end();
  }
}
main().catch((error: unknown) => {
  // Database messages/details can contain raw input; only safe structured diagnostics leave this boundary.
  const safeMessages = new Set([
    'Unknown command', 'ENGINE_CONFIG_MISMATCH', 'SOURCE_BINDING_MISMATCH',
    'INVALID_WORKER_SHARDS', 'INVALID_MONITOR_CONFIG', 'MONITOR_POOL_BOUND',
    'MONITOR_PRIVILEGES_TOO_BROAD', 'MONITOR_PRIVILEGES_MISSING',
    'TELEMETRY_LISTEN_FAILED', 'TELEMETRY_PORT', 'TELEMETRY_ENDPOINT', 'TELEMETRY_SAMPLE_RATIO',
    'WORKER_PRIVILEGES_TOO_BROAD', 'WORKER_PRIVILEGES_MISSING', 'SHARD_NOT_FOUND', 'LEASE_NOT_CURRENT', 'ATTEMPT_ACTIVE',
    'WATCHDOG_PRIVILEGES_TOO_BROAD', 'WATCHDOG_PRIVILEGES_MISSING',
    'Invalid watchdog configuration: separate WATCHDOG_DATABASE_URL and bounded settings required',
    'ATTEMPT_MISMATCH', 'HEAD_MISMATCH',
    'HANDLER_DID_NOT_STOP', 'EXECUTION_ENVELOPE_INVALID',
    'Invalid worker configuration: separate WORKER_DATABASE_URL and bounded lease settings required',
    'Use an explicit local pghelm database URL without query parameters',
    'Invalid configuration: set DATABASE_URL and valid queue, consumer, and pool bounds',
    'Smoke and dispatch queue/consumer names must differ',
    'Invalid dispatcher configuration: explicit SOURCE_GENERATION and bounded settings required',
    'Existing queue cannot be adopted; preserve it for operator reconciliation',
    'Existing queue has no expected consumer; refusing automatic cursor recreation',
    'Smoke cannot consume a registered dispatcher queue',
    'Demo count must be within the configured bounded range',
    'Expected consumer missing; explicitly provision before enabling producers',
    'Ticker requires autovacuum=on', 'Normal subscription required',
  ]);
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  logger.error(error instanceof DispatchFailure
    ? { stage: error.stage, window: error.window, sqlstate: error.sqlstate, fingerprint: error.fingerprint,
      reason: error.reason, fatal: error.fatal }
    : { error: error instanceof Error && safeMessages.has(error.message) ? error.message : 'configuration_or_database_failure',
      sqlstate: /^[0-9A-Z]{5}$/.test(code) ? code : undefined }, 'Command failed');
  process.exitCode = 1;
});
