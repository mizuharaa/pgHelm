ALTER TABLE pghelm.coordination_event DROP CONSTRAINT coordination_event_kind_check;
ALTER TABLE pghelm.coordination_event ADD CHECK (kind IN ('acquired', 'taken_over', 'released', 'expired'));

CREATE FUNCTION pghelm.expire_shard(p_shard integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE s pghelm.shard; t timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ_COMMITTED_REQUIRED' USING ERRCODE = '25001';
  END IF;
  IF p_shard IS NULL OR p_shard NOT BETWEEN 0 AND 4095 THEN
    RAISE EXCEPTION 'INVALID_SHARD_INPUT' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM pghelm.shard WHERE shard_id = p_shard FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', CASE WHEN EXISTS (SELECT 1 FROM pghelm.shard WHERE shard_id = p_shard)
      THEN 'busy' ELSE 'missing' END, 'shardId', p_shard);
  END IF;
  t := clock_timestamp();
  IF s.owner IS NULL THEN RETURN jsonb_build_object('status', 'unowned', 'shardId', p_shard); END IF;
  IF s.expires_at > t THEN RETURN jsonb_build_object('status', 'current', 'shardId', p_shard); END IF;
  IF s.active_attempt_id IS NOT NULL THEN
    INSERT INTO pghelm.attempt_outcome(attempt_id, kind, recorded_at, reason_code)
      VALUES (s.active_attempt_id, 'abandoned', t, 'LEASE_EXPIRED');
  END IF;
  UPDATE pghelm.shard SET owner = NULL, expires_at = NULL, active_attempt_id = NULL, epoch = epoch + 1
    WHERE shard_id = p_shard;
  INSERT INTO pghelm.coordination_event(shard_id, epoch, owner, kind, occurred_at)
    VALUES (p_shard, s.epoch + 1, s.owner, 'expired', t);
  RETURN jsonb_build_object('status', 'expired', 'shardId', p_shard, 'epoch', (s.epoch + 1)::text,
    'previousOwner', s.owner, 'attemptId', s.active_attempt_id, 'jobId', s.current_job_id,
    'expiredAt', s.expires_at, 'recoveredAt', t);
END $$;
REVOKE ALL ON FUNCTION pghelm.expire_shard(integer) FROM PUBLIC;
