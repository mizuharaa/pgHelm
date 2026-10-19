import { setTimeout as delay } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { pino, type Logger } from 'pino';
import { z } from 'zod';
import { watchdogConfigSchema, type WatchdogConfig } from './config.js';
import { boundTransactionTime, transaction } from './db.js';
import { requireWorkerPrivileges } from './leases.js';
import type { Telemetry } from './telemetry.js';

export type Expiry = { status: 'current' | 'unowned' | 'busy' | 'missing'; shardId: number }
  | { status: 'expired'; shardId: number; epoch: string; previousOwner: string;
    attemptId: string | null; jobId: string | null; expiredAt: string; recoveredAt: string };
export type WatchdogPage = {
  nextCursor: number; scanned: number; busy: number; missing: number; recovered: number; abandoned: number;
  observationStatus: 'available' | 'unavailable' | 'skipped'; observationSqlstate?: string;
  observedShards: number | null; pendingHeads: number | null; unownedPendingHeads: number | null;
  dueRetries: number | null; exhaustedHeads: number | null; oldestPendingAgeMs: number | null;
};

async function bounded<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(pool, async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await client.query("SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '5s'");
    await boundTransactionTime(client);
    return work(client);
  });
}

export async function expireShard(pool: Pool, shardId: number): Promise<Expiry> {
  z.number().int().min(0).max(4095).parse(shardId);
  return bounded(pool, async client => (await client.query<{ value: Expiry }>(
    'SELECT pghelm.expire_shard($1) AS value', [shardId])).rows[0]!.value);
}

export async function watchdogPass(pool: Pool, input: WatchdogConfig, afterShardId = -1,
  signal?: AbortSignal): Promise<WatchdogPage> {
  const config = watchdogConfigSchema.parse(input);
  z.number().int().min(-1).max(4095).parse(afterShardId);
  const result: WatchdogPage = { nextCursor: afterShardId, scanned: 0, busy: 0, missing: 0,
    recovered: 0, abandoned: 0, observationStatus: 'skipped', observedShards: null, pendingHeads: null,
    unownedPendingHeads: null, dueRetries: null, exhaustedHeads: null, oldestPendingAgeMs: null };
  if (signal?.aborted) return result;
  const page = await bounded(pool, async client => (await client.query<{ shard_id: number }>(
    'SELECT shard_id FROM pghelm.shard WHERE shard_id > $1 ORDER BY shard_id LIMIT $2',
    [afterShardId, config.pageSize])).rows);
  const observed: number[] = [];
  for (const row of page) {
    if (signal?.aborted) break;
    const expiry = await expireShard(pool, row.shard_id);
    result.scanned++;
    result.nextCursor = row.shard_id;
    if (expiry.status === 'busy') result.busy++;
    else if (expiry.status === 'missing') result.missing++;
    else {
      observed.push(row.shard_id);
      if (expiry.status === 'expired') {
        result.recovered++;
        if (expiry.attemptId !== null) result.abandoned++;
      }
    }
  }
  if (result.scanned === page.length && page.length < config.pageSize) result.nextCursor = -1;
  if (observed.length && !signal?.aborted) {
    // These are bounded page observations, not locked scheduling decisions or global backlog totals.
    const rows = await bounded(pool, async client => (await client.query<{
      pending: boolean; unowned: boolean; due: boolean; exhausted: boolean; age_ms: number | null;
    }>(`WITH observed_time AS MATERIALIZED (SELECT clock_timestamp() AS at)
      SELECT j.job_id IS NOT NULL AS pending, s.owner IS NULL AS unowned,
        COALESCE(s.next_attempt_at <= t.at, false) AS due,
        s.attempt_count >= 3 AND s.active_attempt_id IS NULL AS exhausted,
        CASE WHEN j.job_id IS NOT NULL THEN greatest(0, extract(epoch FROM (t.at - j.staged_at)) * 1000)::float8 END AS age_ms
      FROM pghelm.shard s CROSS JOIN observed_time t
      LEFT JOIN LATERAL (SELECT job_id, staged_at FROM pghelm.job
        WHERE shard_id=s.shard_id AND ingest_seq>s.progress_seq ORDER BY ingest_seq LIMIT 1) j ON true
      WHERE s.shard_id=ANY($1::integer[])`, [observed])).rows).catch(error => {
      // Reporting failure must not rewind the cursor past already committed recoveries.
      result.observationStatus = 'unavailable';
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      if (/^[0-9A-Z]{5}$/.test(code)) result.observationSqlstate = code;
      return null;
    });
    if (rows === null) return result;
    result.observationStatus = 'available';
    result.observedShards = rows.length;
    result.pendingHeads = result.unownedPendingHeads = result.dueRetries = result.exhaustedHeads = 0;
    for (const row of rows) {
      if (!row.pending) continue;
      result.pendingHeads++;
      if (row.unowned) result.unownedPendingHeads++;
      if (row.due) result.dueRetries++;
      if (row.exhausted) result.exhaustedHeads++;
      if (row.age_ms !== null) result.oldestPendingAgeMs = Math.max(result.oldestPendingAgeMs ?? 0, row.age_ms);
    }
  }
  return result;
}

async function requireWatchdogPrivileges(pool: Pool): Promise<void> {
  try { await requireWorkerPrivileges(pool); }
  catch (error) {
    if (error instanceof Error && error.message === 'WORKER_PRIVILEGES_TOO_BROAD') {
      throw new Error('WATCHDOG_PRIVILEGES_TOO_BROAD');
    }
    throw error;
  }
  const privileges = await bounded(pool, async client => (await client.query<{ allowed: boolean; unsafe: boolean }>(`SELECT
    has_function_privilege(current_user,'pghelm.expire_shard(integer)','EXECUTE')
    AND has_table_privilege(current_user,'pghelm.shard','SELECT')
    AND has_schema_privilege(current_user,'pghelm','USAGE')
    AND has_language_privilege(current_user,'plpgsql','USAGE')
    AND (SELECT bool_and(has_column_privilege(current_user,'pghelm.job',column_name,'SELECT'))
      FROM unnest(ARRAY['job_id','shard_id','ingest_seq','staged_at']) AS required(column_name)) AS allowed,
    EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='pghelm.job'::regclass AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname NOT IN ('job_id','shard_id','ingest_seq','staged_at')
      AND has_column_privilege(current_user,a.attrelid,a.attnum,'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='pghelm' AND c.relname NOT IN ('shard','job') AND c.relkind IN ('r','p','v','m','f')
      AND has_any_column_privilege(current_user,c.oid,'SELECT'))
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname IN ('pghelm','pgque') AND p.oid<>'pghelm.expire_shard(integer)'::regprocedure
      AND has_function_privilege(current_user,p.oid,'EXECUTE'))
    OR has_schema_privilege(current_user,'pgque','CREATE')
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='pgque'
      AND CASE WHEN c.relkind IN ('r','p') THEN has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES')
        WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,UPDATE') ELSE false END) AS unsafe`)).rows[0]);
  if (privileges?.unsafe !== false) throw new Error('WATCHDOG_PRIVILEGES_TOO_BROAD');
  if (privileges.allowed !== true) throw new Error('WATCHDOG_PRIVILEGES_MISSING');
}

export async function runWatchdog(pool: Pool, input: WatchdogConfig, signal: AbortSignal,
  logger: Logger = pino(), telemetry?: Telemetry): Promise<void> {
  const config = watchdogConfigSchema.parse(input);
  let ready = false;
  let cursor = -1;
  while (!signal.aborted) {
    try {
      if (!ready) {
        await requireWatchdogPrivileges(pool);
        ready = true;
        logger.info({ pageSize: config.pageSize, pollMs: config.pollMs, poolMax: config.poolMax }, 'Watchdog started');
      }
      if (signal.aborted) break;
      const span = telemetry?.startSpan('watchdog.recover', { 'recovery.cursor': cursor });
      let page: WatchdogPage;
      try { page = await watchdogPass(pool, config, cursor, signal); }
      catch (error) { span?.setStatus({ code: 2, message: 'recovery_outcome_unconfirmed' }); throw error; }
      finally { span?.end(); }
      cursor = page.nextCursor;
      telemetry?.event('watchdog_recovered', page.recovered);
      telemetry?.event('watchdog_abandoned', page.abandoned);
      if (page.observationStatus === 'unavailable') {
        telemetry?.event('watchdog_observation_failed');
        logger.warn({ sqlstate: page.observationSqlstate, nextCursor: cursor }, 'Watchdog observation unavailable');
      }
      logger.info(page, 'Watchdog page observed');
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
      const transient = /^(08|40)[0-9A-Z]{3}$/.test(code) || ['55P03', '57P01', '57P02', '57P03', '57014', '25P04',
        'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(code)
        || error instanceof Error && ['Connection terminated unexpectedly', 'Connection terminated',
          'Connection terminated due to connection timeout', 'timeout expired',
          'timeout exceeded when trying to connect'].includes(error.message);
      // Earlier shard transactions may already have committed, including a lost COMMIT reply.
      logger.warn({ stage: ready ? 'page' : 'startup', outcome: ready ? 'unknown_or_partial' : 'not_started',
        sqlstate: /^[0-9A-Z]{5}$/.test(code) ? code : undefined, transient }, 'Watchdog operation failed');
      if (!transient) throw error;
    }
    try { await delay(config.pollMs, undefined, { signal }); }
    catch (error) { if (!signal.aborted) throw error; }
  }
  logger.info('Watchdog drained');
}
