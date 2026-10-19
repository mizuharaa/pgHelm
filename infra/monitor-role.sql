-- Trusted local observer: pg_read_all_stats exposes cluster activity, including SQL text.
-- No login/password, engine transitions, writes, or engine payload reads are granted.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pghelm_monitor') THEN
    CREATE ROLE pghelm_monitor NOLOGIN;
  END IF;
END $$;
GRANT pg_read_all_stats TO pghelm_monitor;
GRANT USAGE ON SCHEMA pghelm, pgque TO pghelm_monitor;
GRANT USAGE ON LANGUAGE plpgsql TO pghelm_monitor;
GRANT SELECT (job_id, staged_at) ON pghelm.job TO pghelm_monitor;
GRANT SELECT (job_id, disposition, source_created_at) ON pghelm.ingress_event TO pghelm_monitor;
GRANT SELECT (owner, expires_at) ON pghelm.shard TO pghelm_monitor;
GRANT SELECT (job_id, attempt_no, started_at) ON pghelm.attempt TO pghelm_monitor;
GRANT SELECT (kind) ON pghelm.attempt_outcome TO pghelm_monitor;
GRANT SELECT (job_id, kind) ON pghelm.terminal TO pghelm_monitor;
GRANT SELECT (kind) ON pghelm.coordination_event TO pghelm_monitor;
GRANT SELECT (queue_id, subscription_id, consumer_id, queue_relation_oid) ON pghelm.source TO pghelm_monitor;
GRANT SELECT (queue_id, queue_data_pfx, queue_ticker_paused) ON pgque.queue TO pghelm_monitor;
GRANT SELECT (tick_queue, tick_id, tick_time) ON pgque.tick TO pghelm_monitor;
GRANT SELECT (sub_id, sub_queue, sub_consumer, sub_last_tick) ON pgque.subscription TO pghelm_monitor;
-- Pinned PgQue already grants PUBLIC SELECT on its tables, including retry_queue.
-- This role does not revoke upstream PUBLIC grants or promise isolation from them.
