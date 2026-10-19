-- Slice 4 policy is database-owned: at most three durable starts per job;
-- handler failures wait one then two seconds. Lease expiry delays crash recovery.
ALTER TABLE pghelm.shard ADD COLUMN next_attempt_at timestamptz;
ALTER TABLE pghelm.shard ADD CHECK (next_attempt_at IS NULL OR (current_job_id IS NOT NULL AND active_attempt_id IS NULL));

ALTER TABLE pghelm.attempt_outcome DROP CONSTRAINT attempt_outcome_kind_check;
ALTER TABLE pghelm.attempt_outcome ADD CHECK (kind IN ('success', 'abandoned', 'failure'));
ALTER TABLE pghelm.attempt_outcome ADD COLUMN reason_code text;
ALTER TABLE pghelm.attempt_outcome ADD COLUMN next_attempt_at timestamptz;
ALTER TABLE pghelm.attempt_outcome ADD CHECK (
  (kind = 'success' AND reason_code IS NULL AND next_attempt_at IS NULL)
  OR (kind = 'failure' AND reason_code IS NOT NULL AND reason_code IN ('HANDLER_ERROR', 'HANDLER_TIMEOUT'))
  OR (kind = 'abandoned' AND (reason_code IS NULL OR reason_code = 'LEASE_EXPIRED') AND next_attempt_at IS NULL)
);

-- An exhausted abandoned attempt remains abandoned; never rewrite historical outcomes.
ALTER TABLE pghelm.terminal DROP CONSTRAINT terminal_attempt_id_kind_fkey;
ALTER TABLE pghelm.terminal DROP CONSTRAINT terminal_kind_check;
ALTER TABLE pghelm.terminal ADD COLUMN outcome_kind text NOT NULL DEFAULT 'success';
ALTER TABLE pghelm.terminal ADD COLUMN reason_code text;
ALTER TABLE pghelm.terminal ADD FOREIGN KEY (attempt_id, outcome_kind) REFERENCES pghelm.attempt_outcome(attempt_id, kind);
ALTER TABLE pghelm.terminal ADD CHECK (
  (kind = 'success' AND outcome_kind = 'success' AND reason_code IS NULL)
  OR (kind = 'failure' AND outcome_kind IN ('failure', 'abandoned') AND reason_code IS NOT NULL
    AND reason_code IN ('HANDLER_ERROR', 'HANDLER_TIMEOUT', 'LEASE_EXPIRED'))
);

CREATE FUNCTION pghelm.fail_attempt(p_shard integer, p_owner uuid, p_epoch bigint, p_attempt uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; a pghelm.attempt; o pghelm.attempt_outcome; j pghelm.job; t timestamptz; due timestamptz; exhausted boolean;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ_COMMITTED_REQUIRED' USING ERRCODE = '25001';
  END IF;
  IF p_shard IS NULL OR p_shard < 0 OR p_owner IS NULL OR p_epoch IS NULL OR p_epoch <= 0
    OR p_attempt IS NULL OR p_reason IS NULL OR p_reason NOT IN ('HANDLER_ERROR', 'HANDLER_TIMEOUT') THEN
    RAISE EXCEPTION 'INVALID_ATTEMPT_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM pghelm.shard WHERE shard_id = p_shard FOR NO KEY UPDATE;
  SELECT * INTO a FROM pghelm.attempt WHERE attempt_id = p_attempt;
  SELECT * INTO o FROM pghelm.attempt_outcome WHERE attempt_id = p_attempt;
  IF a.shard_id = p_shard AND a.owner = p_owner AND a.epoch = p_epoch AND o.kind = 'failure' THEN
    IF o.reason_code <> p_reason THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
    RETURN jsonb_build_object('status', 'already_failed', 'jobId', a.job_id, 'attemptId', p_attempt,
      'terminal', o.next_attempt_at IS NULL, 'nextAttemptAt', o.next_attempt_at, 'errorCode', o.reason_code);
  END IF;
  IF s.owner IS DISTINCT FROM p_owner OR s.epoch IS DISTINCT FROM p_epoch
    OR s.expires_at IS NULL OR s.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  IF s.active_attempt_id IS DISTINCT FROM p_attempt OR s.current_job_id IS DISTINCT FROM a.job_id
    OR a.shard_id IS DISTINCT FROM p_shard OR a.owner IS DISTINCT FROM p_owner
    OR a.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
  SELECT * INTO j FROM pghelm.job WHERE job_id = a.job_id;
  IF j.shard_id IS DISTINCT FROM p_shard OR j.ingest_seq <= s.progress_seq THEN RAISE EXCEPTION 'HEAD_MISMATCH'; END IF;
  exhausted := s.attempt_count >= 3;
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  due := CASE WHEN exhausted THEN NULL ELSE t + power(2, s.attempt_count - 1) * interval '1 second' END;
  INSERT INTO pghelm.attempt_outcome(attempt_id, kind, recorded_at, reason_code, next_attempt_at)
    VALUES (p_attempt, 'failure', t, p_reason, due);
  IF exhausted THEN
    INSERT INTO pghelm.terminal(job_id, shard_id, attempt_id, kind, accepted_at, outcome_kind, reason_code)
      VALUES (a.job_id, p_shard, p_attempt, 'failure', t, 'failure', p_reason);
    UPDATE pghelm.shard SET progress_seq = j.ingest_seq, current_job_id = NULL,
      active_attempt_id = NULL, attempt_count = 0, next_attempt_at = NULL WHERE shard_id = p_shard;
  ELSE
    UPDATE pghelm.shard SET active_attempt_id = NULL, next_attempt_at = due WHERE shard_id = p_shard;
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN exhausted THEN 'terminal_failed' ELSE 'retry_scheduled' END,
    'jobId', a.job_id, 'attemptId', p_attempt, 'terminal', exhausted, 'nextAttemptAt', due, 'errorCode', p_reason);
END $$;
REVOKE ALL ON FUNCTION pghelm.fail_attempt(integer, uuid, bigint, uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION pghelm.start_attempt(p_shard integer, p_owner uuid, p_epoch bigint, p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; a pghelm.attempt; j pghelm.job; o pghelm.attempt_outcome; t timestamptz;
BEGIN
  IF p_attempt IS NULL THEN RAISE EXCEPTION 'INVALID_ATTEMPT_INPUT' USING ERRCODE = '22023'; END IF;
  s := pghelm.lock_owned_shard(p_shard, p_owner, p_epoch);
  SELECT * INTO a FROM pghelm.attempt WHERE attempt_id = p_attempt;
  IF FOUND THEN
    IF s.active_attempt_id = p_attempt AND a.job_id = s.current_job_id
      AND a.shard_id = p_shard AND a.owner = p_owner AND a.epoch = p_epoch THEN
      SELECT * INTO j FROM pghelm.job WHERE job_id = a.job_id;
      RETURN jsonb_build_object('status', 'already_started', 'jobId', a.job_id, 'attemptId', a.attempt_id,
        'attemptNo', a.attempt_no, 'epoch', a.epoch::text, 'envelope', j.envelope);
    END IF;
    RAISE EXCEPTION 'ATTEMPT_MISMATCH';
  END IF;
  IF s.active_attempt_id IS NOT NULL THEN RAISE EXCEPTION 'ATTEMPT_ACTIVE'; END IF;
  SELECT * INTO j FROM pghelm.job WHERE shard_id = p_shard AND ingest_seq > s.progress_seq
    ORDER BY ingest_seq LIMIT 1;
  IF NOT FOUND THEN
    IF s.current_job_id IS NOT NULL THEN RAISE EXCEPTION 'HEAD_MISMATCH'; END IF;
    RETURN jsonb_build_object('status', 'idle');
  END IF;
  IF s.current_job_id IS NOT NULL AND s.current_job_id <> j.job_id THEN RAISE EXCEPTION 'HEAD_MISMATCH'; END IF;
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  IF s.attempt_count >= 3 THEN
    SELECT * INTO a FROM pghelm.attempt WHERE job_id = j.job_id ORDER BY attempt_no DESC LIMIT 1;
    SELECT * INTO o FROM pghelm.attempt_outcome WHERE attempt_id = a.attempt_id;
    IF a.shard_id IS DISTINCT FROM p_shard OR o.kind IS DISTINCT FROM 'abandoned' THEN
      RAISE EXCEPTION 'HEAD_MISMATCH';
    END IF;
    -- Legacy abandoned outcomes retain their original kind and timestamps.
    t := clock_timestamp();
    IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
    INSERT INTO pghelm.terminal(job_id, shard_id, attempt_id, kind, accepted_at, outcome_kind, reason_code)
      VALUES (j.job_id, p_shard, a.attempt_id, 'failure', t, 'abandoned', 'LEASE_EXPIRED');
    UPDATE pghelm.shard SET progress_seq = j.ingest_seq, current_job_id = NULL,
      active_attempt_id = NULL, attempt_count = 0, next_attempt_at = NULL WHERE shard_id = p_shard;
    RETURN jsonb_build_object('status', 'terminalized', 'jobId', j.job_id, 'attemptId', a.attempt_id, 'errorCode', 'LEASE_EXPIRED');
  END IF;
  IF s.next_attempt_at > t THEN
    RETURN jsonb_build_object('status', 'waiting', 'jobId', j.job_id, 'nextAttemptAt', s.next_attempt_at);
  END IF;
  INSERT INTO pghelm.attempt(attempt_id, job_id, shard_id, owner, epoch, attempt_no, started_at)
    VALUES (p_attempt, j.job_id, p_shard, p_owner, p_epoch, s.attempt_count + 1, t);
  UPDATE pghelm.shard SET current_job_id = j.job_id, active_attempt_id = p_attempt,
    attempt_count = attempt_count + 1, next_attempt_at = NULL WHERE shard_id = p_shard RETURNING * INTO s;
  RETURN jsonb_build_object('status', 'started', 'jobId', j.job_id, 'attemptId', p_attempt,
    'attemptNo', s.attempt_count, 'epoch', p_epoch::text, 'envelope', j.envelope);
END $$;
REVOKE ALL ON FUNCTION pghelm.start_attempt(integer, uuid, bigint, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION pghelm.complete_attempt(p_shard integer, p_owner uuid, p_epoch bigint, p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; a pghelm.attempt; j pghelm.job; t timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ_COMMITTED_REQUIRED' USING ERRCODE = '25001';
  END IF;
  IF p_shard IS NULL OR p_shard < 0 OR p_owner IS NULL OR p_epoch IS NULL OR p_epoch <= 0 OR p_attempt IS NULL THEN
    RAISE EXCEPTION 'INVALID_ATTEMPT_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM pghelm.shard WHERE shard_id = p_shard FOR NO KEY UPDATE;
  SELECT * INTO a FROM pghelm.attempt WHERE attempt_id = p_attempt;
  IF a.shard_id = p_shard AND a.owner = p_owner AND a.epoch = p_epoch
    AND EXISTS (SELECT 1 FROM pghelm.terminal WHERE attempt_id = p_attempt AND kind = 'success') THEN
    RETURN jsonb_build_object('status', 'already_completed', 'jobId', a.job_id, 'attemptId', p_attempt);
  END IF;
  IF s.owner IS DISTINCT FROM p_owner OR s.epoch IS DISTINCT FROM p_epoch
    OR s.expires_at IS NULL OR s.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  IF s.active_attempt_id IS DISTINCT FROM p_attempt OR s.current_job_id IS DISTINCT FROM a.job_id
    OR a.shard_id IS DISTINCT FROM p_shard OR a.owner IS DISTINCT FROM p_owner
    OR a.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
  SELECT * INTO j FROM pghelm.job WHERE job_id = a.job_id;
  IF j.shard_id IS DISTINCT FROM p_shard OR j.ingest_seq <= s.progress_seq THEN RAISE EXCEPTION 'HEAD_MISMATCH'; END IF;
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  INSERT INTO pghelm.attempt_outcome(attempt_id, kind, recorded_at) VALUES (p_attempt, 'success', t);
  INSERT INTO pghelm.terminal(job_id, shard_id, attempt_id, kind, accepted_at, outcome_kind)
    VALUES (a.job_id, p_shard, p_attempt, 'success', t, 'success');
  UPDATE pghelm.shard SET progress_seq = j.ingest_seq, current_job_id = NULL,
    active_attempt_id = NULL, attempt_count = 0, next_attempt_at = NULL WHERE shard_id = p_shard;
  RETURN jsonb_build_object('status', 'completed', 'jobId', a.job_id, 'attemptId', p_attempt);
END $$;
REVOKE ALL ON FUNCTION pghelm.complete_attempt(integer, uuid, bigint, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION pghelm.acquire_lease(p_shard integer, p_owner uuid, p_ttl integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; t timestamptz; transition text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ_COMMITTED_REQUIRED' USING ERRCODE = '25001';
  END IF;
  IF p_shard IS NULL OR p_shard < 0 OR p_owner IS NULL OR p_ttl IS NULL OR p_ttl NOT BETWEEN 100 AND 60000 THEN
    RAISE EXCEPTION 'INVALID_LEASE_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM pghelm.shard WHERE shard_id = p_shard FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM pghelm.shard WHERE shard_id = p_shard) THEN RAISE EXCEPTION 'SHARD_NOT_FOUND'; END IF;
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  t := clock_timestamp();
  IF s.owner IS NOT NULL AND s.expires_at > t THEN
    IF s.owner <> p_owner THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    RETURN jsonb_build_object('status', 'already_owned', 'shardId', p_shard, 'owner', s.owner,
      'epoch', s.epoch::text, 'expiresAt', s.expires_at);
  END IF;
  transition := CASE WHEN s.owner IS NULL THEN 'acquired' ELSE 'taken_over' END;
  IF s.active_attempt_id IS NOT NULL THEN
    INSERT INTO pghelm.attempt_outcome(attempt_id, kind, recorded_at, reason_code)
      VALUES (s.active_attempt_id, 'abandoned', t, 'LEASE_EXPIRED');
  END IF;
  UPDATE pghelm.shard SET owner = p_owner, epoch = epoch + 1,
    expires_at = t + p_ttl * interval '1 millisecond', renewed_at = t, active_attempt_id = NULL
    WHERE shard_id = p_shard RETURNING * INTO s;
  INSERT INTO pghelm.coordination_event(shard_id, epoch, owner, kind, occurred_at)
    VALUES (p_shard, s.epoch, p_owner, transition, t);
  RETURN jsonb_build_object('status', transition, 'shardId', p_shard, 'owner', s.owner,
    'epoch', s.epoch::text, 'expiresAt', s.expires_at);
END $$;
REVOKE ALL ON FUNCTION pghelm.acquire_lease(integer, uuid, integer) FROM PUBLIC;
