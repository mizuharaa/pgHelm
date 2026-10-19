import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import { pino, type Logger } from 'pino';
import { z } from 'zod';
import { collectDatabaseMetrics, requireMonitorPrivileges } from './database-metrics.js';
import type { Telemetry } from './telemetry.js';

export async function runMonitor(pool: Pool, telemetry: Telemetry, signal: AbortSignal, port: number,
  pollMs = 10_000, logger: Logger = pino()): Promise<void> {
  z.number().int().min(1000).max(60_000).parse(pollMs);
  if (pool.options.max !== 1) throw new Error('MONITOR_POOL_BOUND');
  await requireMonitorPrivileges(pool);
  let snapshot = '', success = 0, lastSuccess = 0, sampledAt = 0, failures = 0;
  await telemetry.serve(port, () => {
    telemetry.pool(pool);
    return `# TYPE pghelm_monitor_collection_success gauge\npghelm_monitor_collection_success ${success}\n`
      + `# TYPE pghelm_monitor_last_success_timestamp_seconds gauge\npghelm_monitor_last_success_timestamp_seconds ${lastSuccess}\n`
      + `# TYPE pghelm_monitor_snapshot_age_seconds gauge\npghelm_monitor_snapshot_age_seconds ${sampledAt ? Math.max(0, Date.now() / 1000 - sampledAt) : 'NaN'}\n`
      + `# TYPE pghelm_monitor_failures_total counter\npghelm_monitor_failures_total ${failures}\n${snapshot}`;
  });
  while (!signal.aborted) {
    const span = telemetry.startSpan('monitor.sample');
    const sampleStarted = Date.now() / 1000;
    try {
      // No overlapping samples and no database query in the scrape callback.
      snapshot = await collectDatabaseMetrics(pool);
      success = 1; lastSuccess = Date.now() / 1000; sampledAt = sampleStarted;
    } catch (error) {
      snapshot = ''; success = 0; failures++;
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      logger.warn({ sqlstate: /^[0-9A-Z]{5}$/.test(code) ? code : undefined }, 'Database metrics unavailable');
      span.setStatus({ code: 2, message: 'database_metrics_unavailable' });
    } finally { span.end(); }
    try { await delay(pollMs, undefined, { signal }); }
    catch (error) { if (!signal.aborted) throw error; }
  }
}
