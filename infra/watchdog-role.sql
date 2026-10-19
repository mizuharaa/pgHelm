-- Admin-invoked after migrations; this artifact creates no login or password.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pghelm_watchdog') THEN
    CREATE ROLE pghelm_watchdog NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA pghelm TO pghelm_watchdog;
-- The bounded transaction helper uses DO even when PUBLIC language usage is revoked.
GRANT USAGE ON LANGUAGE plpgsql TO pghelm_watchdog;
GRANT SELECT ON pghelm.shard TO pghelm_watchdog;
GRANT SELECT(job_id, shard_id, ingest_seq, staged_at) ON pghelm.job TO pghelm_watchdog;
GRANT EXECUTE ON FUNCTION pghelm.expire_shard(integer) TO pghelm_watchdog;
