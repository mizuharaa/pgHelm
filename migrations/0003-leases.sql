CREATE TABLE pghelm.shard (
  shard_id integer PRIMARY KEY,
  engine_id boolean NOT NULL DEFAULT true,
  shard_count integer NOT NULL,
  routing_version integer NOT NULL DEFAULT 1,
  owner uuid,
  epoch bigint NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  expires_at timestamptz,
  renewed_at timestamptz,
  progress_seq bigint NOT NULL DEFAULT 0 CHECK (progress_seq >= 0),
  current_job_id uuid REFERENCES pghelm.job,
  active_attempt_id uuid,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  CHECK (shard_id >= 0 AND shard_id < shard_count),
  CHECK ((owner IS NULL) = (expires_at IS NULL)),
  CHECK (owner IS NULL OR renewed_at IS NOT NULL),
  CHECK (active_attempt_id IS NULL OR (current_job_id IS NOT NULL AND owner IS NOT NULL)),
  CHECK (current_job_id IS NOT NULL OR attempt_count = 0),
  FOREIGN KEY (engine_id, shard_count, routing_version)
    REFERENCES pghelm.engine (singleton, shard_count, routing_version)
);

INSERT INTO pghelm.shard(shard_id, shard_count, routing_version)
  SELECT generate_series(0, shard_count - 1), shard_count, routing_version FROM pghelm.engine;
ALTER TABLE pghelm.job ADD CONSTRAINT job_shard_fk FOREIGN KEY (shard_id) REFERENCES pghelm.shard;

CREATE TABLE pghelm.attempt (
  attempt_id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES pghelm.job,
  shard_id integer NOT NULL REFERENCES pghelm.shard,
  owner uuid NOT NULL,
  epoch bigint NOT NULL CHECK (epoch > 0),
  attempt_no integer NOT NULL CHECK (attempt_no > 0),
  started_at timestamptz NOT NULL,
  UNIQUE (job_id, attempt_no),
  UNIQUE (attempt_id, job_id, shard_id)
);
ALTER TABLE pghelm.shard ADD CONSTRAINT shard_active_attempt_fk
  FOREIGN KEY (active_attempt_id, current_job_id, shard_id)
  REFERENCES pghelm.attempt (attempt_id, job_id, shard_id);

CREATE TABLE pghelm.attempt_outcome (
  attempt_id uuid PRIMARY KEY REFERENCES pghelm.attempt,
  kind text NOT NULL CHECK (kind IN ('success', 'abandoned')),
  recorded_at timestamptz NOT NULL,
  UNIQUE (attempt_id, kind)
);
CREATE TABLE pghelm.terminal (
  job_id uuid PRIMARY KEY REFERENCES pghelm.job,
  shard_id integer NOT NULL,
  attempt_id uuid NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind = 'success'),
  accepted_at timestamptz NOT NULL,
  FOREIGN KEY (attempt_id, job_id, shard_id) REFERENCES pghelm.attempt (attempt_id, job_id, shard_id),
  FOREIGN KEY (attempt_id, kind) REFERENCES pghelm.attempt_outcome (attempt_id, kind)
);
CREATE TABLE pghelm.coordination_event (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shard_id integer NOT NULL REFERENCES pghelm.shard,
  epoch bigint NOT NULL CHECK (epoch > 0),
  owner uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('acquired', 'taken_over', 'released')),
  occurred_at timestamptz NOT NULL,
  UNIQUE (shard_id, epoch, kind)
);
CREATE INDEX coordination_shard_history ON pghelm.coordination_event(shard_id, event_id);

CREATE FUNCTION pghelm.acquire_lease(p_shard integer, p_owner uuid, p_ttl integer)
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
    IF NOT EXISTS (SELECT 1 FROM pghelm.shard WHERE shard_id = p_shard) THEN
      RAISE EXCEPTION 'SHARD_NOT_FOUND';
    END IF;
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
    INSERT INTO pghelm.attempt_outcome VALUES (s.active_attempt_id, 'abandoned', t);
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

-- Private helper keeps lock acquisition and fresh-time validation identical across transitions.
CREATE FUNCTION pghelm.lock_owned_shard(p_shard integer, p_owner uuid, p_epoch bigint)
RETURNS pghelm.shard LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; t timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ_COMMITTED_REQUIRED' USING ERRCODE = '25001';
  END IF;
  IF p_shard IS NULL OR p_shard < 0 OR p_owner IS NULL OR p_epoch IS NULL OR p_epoch <= 0 THEN
    RAISE EXCEPTION 'INVALID_LEASE_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM pghelm.shard WHERE shard_id = p_shard FOR NO KEY UPDATE;
  t := clock_timestamp();
  IF s.owner IS DISTINCT FROM p_owner OR s.epoch IS DISTINCT FROM p_epoch
    OR s.expires_at IS NULL OR s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  RETURN s;
END $$;
REVOKE ALL ON FUNCTION pghelm.lock_owned_shard(integer, uuid, bigint) FROM PUBLIC;

CREATE FUNCTION pghelm.renew_lease(p_shard integer, p_owner uuid, p_epoch bigint, p_ttl integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; t timestamptz;
BEGIN
  IF p_ttl IS NULL OR p_ttl NOT BETWEEN 100 AND 60000 THEN
    RAISE EXCEPTION 'INVALID_LEASE_INPUT' USING ERRCODE = '22023';
  END IF;
  s := pghelm.lock_owned_shard(p_shard, p_owner, p_epoch);
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  UPDATE pghelm.shard SET expires_at = t + p_ttl * interval '1 millisecond', renewed_at = t
    WHERE shard_id = p_shard RETURNING * INTO s;
  RETURN jsonb_build_object('status', 'renewed', 'shardId', p_shard, 'owner', s.owner,
    'epoch', s.epoch::text, 'expiresAt', s.expires_at);
END $$;
REVOKE ALL ON FUNCTION pghelm.renew_lease(integer, uuid, bigint, integer) FROM PUBLIC;

CREATE FUNCTION pghelm.release_lease(p_shard integer, p_owner uuid, p_epoch bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; t timestamptz;
BEGIN
  s := pghelm.lock_owned_shard(p_shard, p_owner, p_epoch);
  IF s.active_attempt_id IS NOT NULL THEN RAISE EXCEPTION 'ATTEMPT_ACTIVE'; END IF;
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  UPDATE pghelm.shard SET owner = NULL, expires_at = NULL, epoch = epoch + 1
    WHERE shard_id = p_shard RETURNING * INTO s;
  INSERT INTO pghelm.coordination_event(shard_id, epoch, owner, kind, occurred_at)
    VALUES (p_shard, s.epoch, p_owner, 'released', t);
  RETURN jsonb_build_object('status', 'released', 'epoch', s.epoch::text);
END $$;
REVOKE ALL ON FUNCTION pghelm.release_lease(integer, uuid, bigint) FROM PUBLIC;

CREATE FUNCTION pghelm.start_attempt(p_shard integer, p_owner uuid, p_epoch bigint, p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; a pghelm.attempt; j pghelm.job; t timestamptz;
BEGIN
  IF p_attempt IS NULL THEN RAISE EXCEPTION 'INVALID_ATTEMPT_INPUT' USING ERRCODE = '22023'; END IF;
  s := pghelm.lock_owned_shard(p_shard, p_owner, p_epoch);
  SELECT * INTO a FROM pghelm.attempt WHERE attempt_id = p_attempt;
  IF FOUND THEN
    IF s.active_attempt_id = p_attempt AND a.job_id = s.current_job_id
      AND a.shard_id = p_shard AND a.owner = p_owner AND a.epoch = p_epoch THEN
      RETURN jsonb_build_object('status', 'already_started', 'jobId', a.job_id, 'attemptId', a.attempt_id,
        'attemptNo', a.attempt_no, 'epoch', a.epoch::text);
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
  INSERT INTO pghelm.attempt VALUES (p_attempt, j.job_id, p_shard, p_owner, p_epoch, s.attempt_count + 1, t);
  UPDATE pghelm.shard SET current_job_id = j.job_id, active_attempt_id = p_attempt, attempt_count = attempt_count + 1
    WHERE shard_id = p_shard RETURNING * INTO s;
  RETURN jsonb_build_object('status', 'started', 'jobId', j.job_id, 'attemptId', p_attempt,
    'attemptNo', s.attempt_count, 'epoch', p_epoch::text);
END $$;
REVOKE ALL ON FUNCTION pghelm.start_attempt(integer, uuid, bigint, uuid) FROM PUBLIC;

CREATE FUNCTION pghelm.complete_attempt(p_shard integer, p_owner uuid, p_epoch bigint, p_attempt uuid)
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
    AND EXISTS (SELECT 1 FROM pghelm.terminal WHERE attempt_id = p_attempt) THEN
    RETURN jsonb_build_object('status', 'already_completed', 'jobId', a.job_id, 'attemptId', p_attempt);
  END IF;
  IF s.owner IS DISTINCT FROM p_owner OR s.epoch IS DISTINCT FROM p_epoch
    OR s.expires_at IS NULL OR s.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  IF s.active_attempt_id IS DISTINCT FROM p_attempt OR s.current_job_id IS DISTINCT FROM a.job_id
    OR a.shard_id IS DISTINCT FROM p_shard OR a.owner IS DISTINCT FROM p_owner
    OR a.epoch IS DISTINCT FROM p_epoch THEN RAISE EXCEPTION 'ATTEMPT_MISMATCH'; END IF;
  SELECT * INTO j FROM pghelm.job WHERE job_id = a.job_id;
  IF j.shard_id IS DISTINCT FROM p_shard OR j.ingest_seq <= s.progress_seq THEN RAISE EXCEPTION 'HEAD_MISMATCH'; END IF;
  -- Acceptance linearizes here; the row remains locked until COMMIT, even across expiry.
  t := clock_timestamp();
  IF s.expires_at <= t THEN RAISE EXCEPTION 'LEASE_NOT_CURRENT'; END IF;
  INSERT INTO pghelm.attempt_outcome VALUES (p_attempt, 'success', t);
  INSERT INTO pghelm.terminal VALUES (a.job_id, p_shard, p_attempt, 'success', t);
  UPDATE pghelm.shard SET progress_seq = j.ingest_seq, current_job_id = NULL,
    active_attempt_id = NULL, attempt_count = 0 WHERE shard_id = p_shard;
  RETURN jsonb_build_object('status', 'completed', 'jobId', a.job_id, 'attemptId', p_attempt);
END $$;
REVOKE ALL ON FUNCTION pghelm.complete_attempt(integer, uuid, bigint, uuid) FROM PUBLIC;
