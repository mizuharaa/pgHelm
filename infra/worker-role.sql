-- Admin-invoked after migrations; this artifact creates no login or password.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pghelm_worker') THEN
    CREATE ROLE pghelm_worker NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA pghelm TO pghelm_worker;
-- The transaction timer's DO block also works when PUBLIC language usage is revoked.
GRANT USAGE ON LANGUAGE plpgsql TO pghelm_worker;
GRANT SELECT ON pghelm.shard, pghelm.attempt, pghelm.attempt_outcome,
  pghelm.terminal, pghelm.coordination_event TO pghelm_worker;
GRANT EXECUTE ON FUNCTION pghelm.acquire_lease(integer,uuid,integer),
  pghelm.renew_lease(integer,uuid,bigint,integer), pghelm.release_lease(integer,uuid,bigint),
  pghelm.start_attempt(integer,uuid,bigint,uuid), pghelm.complete_attempt(integer,uuid,bigint,uuid),
  pghelm.fail_attempt(integer,uuid,bigint,uuid,text)
  TO pghelm_worker;
