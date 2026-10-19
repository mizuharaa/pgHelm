import type { Pool, PoolClient } from 'pg';
import { boundTransactionTime, transaction } from './db.js';
import { requireWorkerPrivileges } from './leases.js';

const columns = [
  ['job', 'job_id'], ['job', 'staged_at'],
  ['ingress_event', 'job_id'], ['ingress_event', 'disposition'], ['ingress_event', 'source_created_at'],
  ['shard', 'owner'], ['shard', 'expires_at'],
  ['attempt', 'job_id'], ['attempt', 'attempt_no'], ['attempt', 'started_at'],
  ['attempt_outcome', 'kind'], ['terminal', 'job_id'], ['terminal', 'kind'],
  ['coordination_event', 'kind'],
  ['source', 'queue_id'], ['source', 'subscription_id'], ['source', 'consumer_id'], ['source', 'queue_relation_oid'],
];

async function snapshot<T>(pool: Pool, read: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(pool, async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    await client.query("SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s'; SET LOCAL idle_in_transaction_session_timeout='5s'");
    await boundTransactionTime(client);
    return read(client);
  });
}

export async function requireMonitorPrivileges(pool: Pool): Promise<void> {
  try { await requireWorkerPrivileges(pool); }
  catch (error) {
    if (error instanceof Error && error.message === 'WORKER_PRIVILEGES_TOO_BROAD') throw new Error('MONITOR_PRIVILEGES_TOO_BROAD');
    throw error;
  }
  const result = await snapshot(pool, async (client) => (await client.query<{ unsafe: boolean; allowed: boolean }>(`
    WITH permitted AS (SELECT value->>0 AS relation, value->>1 AS col FROM jsonb_array_elements($1::jsonb))
    SELECT has_schema_privilege(current_user,'pghelm','USAGE')
      AND has_schema_privilege(current_user,'pgque','USAGE')
      AND has_language_privilege(current_user,'plpgsql','USAGE')
      AND pg_has_role(current_user,'pg_read_all_stats','USAGE')
      AND NOT EXISTS (SELECT 1 FROM permitted WHERE NOT has_column_privilege(current_user,'pghelm.'||relation,col,'SELECT')) AS allowed,
      EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='pghelm' AND a.attnum>0 AND NOT a.attisdropped
          AND has_column_privilege(current_user,c.oid,a.attnum,'SELECT')
          AND NOT EXISTS (SELECT 1 FROM permitted WHERE relation=c.relname AND col=a.attname))
      OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname IN ('pghelm','pgque') AND has_function_privilege(current_user,p.oid,'EXECUTE'))
      OR has_schema_privilege(current_user,'pgque','CREATE')
      OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='pgque'
        AND CASE WHEN c.relkind IN ('r','p') THEN has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES')
          WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,UPDATE') ELSE false END) AS unsafe`, [JSON.stringify(columns)])).rows[0]);
  if (result?.unsafe !== false) throw new Error('MONITOR_PRIVILEGES_TOO_BROAD');
  if (!result.allowed) throw new Error('MONITOR_PRIVILEGES_MISSING');
}

// Histograms are rebuilt from retained history, not sequence watermarks: IDs do not imply commit order.
const buckets = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];

export async function collectDatabaseMetrics(pool: Pool): Promise<string> {
  return snapshot(pool, async (client) => {
    const lines: string[] = [];
    const metric = (name: string, help: string, samples: Array<[string, unknown]>) => {
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      for (const [labels, raw] of samples) {
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0) throw new Error('INVALID_DATABASE_METRIC');
        lines.push(`${name}${labels} ${value}`);
      }
    };
    const scalar = (name: string, help: string, raw: unknown) => metric(name, help, [['', raw]]);
    const now = (await client.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0]!.at;
    // shortcut: exact retained-history scans are O(N); replace with reconciled summaries when scrapes approach the 5s query bound.
    const state = (await client.query(`SELECT
      (SELECT count(*) FROM pghelm.job j WHERE NOT EXISTS (SELECT 1 FROM pghelm.terminal t WHERE t.job_id=j.job_id)) AS pending,
      (SELECT coalesce(greatest(0,extract(epoch FROM $1::timestamptz-min(j.staged_at))),0)
        FROM pghelm.job j WHERE NOT EXISTS (SELECT 1 FROM pghelm.terminal t WHERE t.job_id=j.job_id)) AS age,
      (SELECT count(*) FROM pghelm.shard WHERE owner IS NOT NULL AND expires_at>$1) AS leases,
      (SELECT count(*) FROM pghelm.attempt WHERE attempt_no>1) AS retries,
      (SELECT count(*) FROM pghelm.ingress_event WHERE disposition='quarantined') AS quarantine`, [now])).rows[0]!;
    scalar('pghelm_pending_jobs', 'Nonterminal durable inbox jobs including running and retryable jobs.', state.pending);
    scalar('pghelm_oldest_pending_age_seconds', 'Database snapshot time minus oldest nonterminal staged_at; zero when empty.', state.age);
    scalar('pghelm_active_leases', 'Leases valid at the database snapshot observation time.', state.leases);
    scalar('pghelm_retry_attempts', 'Retained durable attempts with attempt_no greater than one; resets with retention.', state.retries);
    scalar('pghelm_quarantined_events', 'Retained ingress events quarantined by validation.', state.quarantine);
    for (const [table, name, kinds] of [
      ['terminal', 'pghelm_terminal_jobs', ['success', 'failure']],
      ['attempt_outcome', 'pghelm_attempt_outcomes', ['success', 'failure', 'abandoned']],
    ] as const) {
      const result = await client.query<{ kind: string; count: string }>(`SELECT kind,count(*) FROM pghelm.${table} GROUP BY kind`);
      metric(name, 'Retained durable records by outcome; gauge can decrease with retention.', kinds.map((kind) => [
        `{outcome="${kind}"}`, result.rows.find((row) => row.kind === kind)?.count ?? 0,
      ]));
    }
    const transitions = await client.query<{ kind: string; count: string }>('SELECT kind,count(*) FROM pghelm.coordination_event GROUP BY kind');
    metric('pghelm_lease_transitions', 'Retained durable ownership transitions, including recovery after uncertain replies.',
      ['acquired', 'taken_over', 'released', 'expired'].map((kind) => [
        `{transition="${kind}"}`, transitions.rows.find((row) => row.kind === kind)?.count ?? 0,
      ]));
    // Physical sizes and PostgreSQL statistics are live/asynchronous, not protected by the durable-row MVCC snapshot.
    const storage = await client.query(`WITH relations AS (
      SELECT c.oid,c.relfrozenxid,c.relminmxid,CASE WHEN n.nspname='pgque' THEN 'pgque'
        WHEN c.relname IN ('job','ingress_event') THEN 'inbox'
        WHEN c.relname IN ('attempt','attempt_outcome','terminal','coordination_event') THEN 'history'
        ELSE 'coordination' END AS category
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('pghelm','pgque') AND c.relkind='r')
      SELECT category, sum(pg_table_size(r.oid)) AS heap, sum(pg_indexes_size(r.oid)) AS indexes,
        sum(coalesce(s.n_dead_tup,0)) AS dead, greatest(0,max(age(relfrozenxid))) AS xid,
        greatest(0,max(mxid_age(relminmxid))) AS multixact
      FROM relations r LEFT JOIN pg_stat_all_tables s ON s.relid=r.oid GROUP BY category`);
    for (const [suffix, column, help] of [
      ['heap_bytes', 'heap', 'Table bytes including TOAST and auxiliary forks; excludes main-table indexes.'],
      ['index_bytes', 'indexes', 'Main-table index bytes.'], ['dead_tuples', 'dead', 'Estimated dead tuples from asynchronous PostgreSQL statistics.'],
      ['xid_age', 'xid', 'Maximum relation transaction freeze age.'], ['multixact_age', 'multixact', 'Maximum relation MultiXact freeze age.'],
    ]) metric(`pghelm_database_${suffix}`, help!, ['pgque', 'inbox', 'history', 'coordination'].map((group) => [
      `{group="${group}"}`, storage.rows.find((row) => row.category === group)?.[column!] ?? 0,
    ]));
    const pressure = (await client.query(`SELECT
      (SELECT wal_bytes FROM pg_stat_wal) AS wal,
      (SELECT extract(epoch FROM stats_reset) FROM pg_stat_wal) AS wal_reset,
      count(*) AS connections, count(*) FILTER (WHERE wait_event_type='Lock') AS waits
      FROM pg_stat_activity WHERE datname=current_database()`)).rows[0]!;
    scalar('pghelm_database_wal_bytes', 'Cluster-wide WAL bytes since PostgreSQL stats reset; includes other databases, not engine attribution.', pressure.wal);
    scalar('pghelm_database_wal_stats_reset_timestamp_seconds', 'Cluster WAL statistics reset Unix timestamp.', pressure.wal_reset);
    scalar('pghelm_database_connections', 'Connections to this database including monitor and idle connections.', pressure.connections);
    scalar('pghelm_database_lock_waits', 'Connections to this database currently waiting for a heavyweight lock.', pressure.waits);
    const slru = await client.query(`SELECT name,blks_hit,blks_read,blks_written FROM pg_stat_slru WHERE name IN ('MultiXactMember','MultiXactOffset')`);
    for (const [field, suffix] of [['blks_hit', 'hits'], ['blks_read', 'reads'], ['blks_written', 'writes']]) {
      metric(`pghelm_database_multixact_slru_${suffix}`, 'Cluster-wide MultiXact SLRU blocks since PostgreSQL statistics reset.',
        ['MultiXactMember', 'MultiXactOffset'].map((name) => [`{kind="${name}"}`, slru.rows.find((row) => row.name === name)?.[field!] ?? 0]));
    }
    // Read-only pinned PgQue v0.2.2 catalog layout; no private mutation or consumer API call.
    const health = (await client.query(`SELECT
      coalesce(max(greatest(0,extract(epoch FROM $1::timestamptz-latest.tick_time))),0) AS ticker_age,
      coalesce(max(greatest(0,extract(epoch FROM latest.tick_time-ack.tick_time))),0) AS consumer_lag,
      count(*) FILTER (WHERE q.queue_id IS NULL OR s.sub_id IS NULL OR latest.tick_time IS NULL OR ack.tick_time IS NULL
        OR to_regclass(q.queue_data_pfx) IS DISTINCT FROM source.queue_relation_oid) AS missing,
      count(*) FILTER (WHERE q.queue_ticker_paused) AS paused, count(*) AS sources
      FROM pghelm.source source LEFT JOIN pgque.queue q ON q.queue_id=source.queue_id
      LEFT JOIN pgque.subscription s ON s.sub_id=source.subscription_id AND s.sub_queue=source.queue_id AND s.sub_consumer=source.consumer_id
      LEFT JOIN LATERAL (SELECT tick_time FROM pgque.tick WHERE tick_queue=q.queue_id ORDER BY tick_id DESC LIMIT 1) latest ON true
      LEFT JOIN pgque.tick ack ON ack.tick_queue=q.queue_id AND ack.tick_id=s.sub_last_tick`, [now])).rows[0]!;
    scalar('pghelm_pgque_ticker_age_seconds', 'Maximum age of latest tick among provisioned sources; idle queues legitimately age.', health.ticker_age);
    scalar('pghelm_pgque_consumer_lag_seconds', 'Maximum latest tick time minus acknowledged tick time; not event count or commit latency.', health.consumer_lag);
    scalar('pghelm_pgque_missing_sources', 'Provisioned sources with missing queue subscription tick or changed queue relation.', health.missing);
    scalar('pghelm_pgque_paused_tickers', 'Provisioned sources whose ticker is paused.', health.paused);
    scalar('pghelm_pgque_sources', 'Provisioned sources; zero means no configured source, not proven queue health.', health.sources);
    const latency = await client.query(`WITH accepted AS (
      SELECT job_id,min(source_created_at) AS source_created_at FROM pghelm.ingress_event WHERE disposition='accepted' GROUP BY job_id
    ), samples AS MATERIALIZED (
      SELECT j.staged_at,i.source_created_at,a.started_at FROM pghelm.job j
      LEFT JOIN accepted i ON i.job_id=j.job_id
      LEFT JOIN pghelm.attempt a ON a.job_id=j.job_id AND a.attempt_no=1
    ), durations AS (
      SELECT 'enqueue_to_dispatch' AS metric,extract(epoch FROM staged_at-source_created_at)::float8 AS seconds FROM samples
      UNION ALL SELECT 'dispatch_to_start',extract(epoch FROM started_at-staged_at)::float8 FROM samples
      UNION ALL SELECT 'enqueue_to_start',extract(epoch FROM started_at-source_created_at)::float8 FROM samples
    ) SELECT metric,count(*) FILTER (WHERE seconds>=0) AS count,coalesce(sum(seconds) FILTER (WHERE seconds>=0),0) AS sum,
      count(*) FILTER (WHERE seconds<0) AS invalid,
      ARRAY(SELECT (SELECT count(*) FROM durations d WHERE d.metric=durations.metric AND seconds>=0 AND seconds<=b)
        FROM unnest($1::float8[]) b) AS buckets
      FROM durations GROUP BY metric`, [buckets]);
    for (const shortName of ['enqueue_to_dispatch', 'dispatch_to_start', 'enqueue_to_start']) {
      const name = `pghelm_${shortName}_seconds`;
      const row = latency.rows.find((row) => row.metric === shortName);
      lines.push(`# HELP ${name} Retained nonnegative database timestamp durations; enqueue is PgQue insertion, not commit.`, `# TYPE ${name} histogram`);
      for (let i = 0; i < buckets.length; i++) lines.push(`${name}_bucket{le="${buckets[i]}"} ${row?.buckets[i] ?? 0}`);
      lines.push(`${name}_bucket{le="+Inf"} ${row?.count ?? 0}`, `${name}_sum ${row?.sum ?? 0}`, `${name}_count ${row?.count ?? 0}`);
      scalar(`${name}_invalid_samples`, 'Negative clock deltas excluded from histogram; investigate database clock movement.', row?.invalid ?? 0);
    }
    return `${lines.join('\n')}\n`;
  });
}
