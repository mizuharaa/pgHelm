CREATE SCHEMA pghelm;
REVOKE ALL ON SCHEMA pghelm FROM PUBLIC;

CREATE TABLE pghelm.engine (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  shard_count integer NOT NULL CHECK (shard_count BETWEEN 1 AND 4096),
  routing_version integer NOT NULL DEFAULT 1 CHECK (routing_version = 1),
  UNIQUE (singleton, shard_count, routing_version)
);

CREATE TABLE pghelm.source (
  source_generation uuid PRIMARY KEY,
  queue_name text NOT NULL,
  consumer_name text NOT NULL,
  queue_id integer NOT NULL,
  subscription_id integer NOT NULL,
  consumer_id integer NOT NULL,
  queue_relation_oid oid NOT NULL,
  initial_batch_limit integer NOT NULL CHECK (initial_batch_limit BETWEEN 1 AND 1000),
  ticker_max_count integer NOT NULL CHECK (ticker_max_count > 0),
  provisioned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (queue_id, queue_relation_oid)
);

-- Only serialized dispatcher transactions may allocate ingestion order.
CREATE SEQUENCE pghelm.ingest_seq AS bigint CACHE 1 NO CYCLE;
CREATE TABLE pghelm.job (
  job_id uuid PRIMARY KEY,
  ingest_seq bigint NOT NULL DEFAULT nextval('pghelm.ingest_seq') UNIQUE,
  idempotency_scope text NOT NULL CHECK (octet_length(idempotency_scope) BETWEEN 1 AND 256),
  idempotency_key text NOT NULL CHECK (octet_length(idempotency_key) BETWEEN 1 AND 256),
  job_type text NOT NULL CHECK (job_type = 'demo.text'),
  schema_version integer NOT NULL CHECK (schema_version = 1),
  grouping_key text CHECK (octet_length(grouping_key) BETWEEN 1 AND 256),
  engine_id boolean NOT NULL DEFAULT true,
  shard_count integer NOT NULL,
  routing_version integer NOT NULL DEFAULT 1,
  shard_id integer NOT NULL CHECK (shard_id >= 0 AND shard_id < shard_count),
  producer_created_at timestamptz NOT NULL,
  staged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object'),
  UNIQUE (idempotency_scope, idempotency_key),
  FOREIGN KEY (engine_id, shard_count, routing_version)
    REFERENCES pghelm.engine (singleton, shard_count, routing_version)
);
CREATE INDEX job_shard_order ON pghelm.job (shard_id, ingest_seq);
ALTER SEQUENCE pghelm.ingest_seq OWNED BY pghelm.job.ingest_seq;

CREATE TABLE pghelm.ingress_event (
  source_generation uuid NOT NULL REFERENCES pghelm.source,
  msg_id bigint NOT NULL,
  batch_id bigint NOT NULL,
  raw_payload text,
  raw_type text,
  source_created_at timestamptz,
  disposition text NOT NULL,
  job_id uuid REFERENCES pghelm.job,
  reason text CHECK (length(reason) BETWEEN 1 AND 80),
  staged_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (source_generation, msg_id),
  CHECK (
    (disposition IN ('accepted', 'duplicate') AND job_id IS NOT NULL AND reason IS NULL)
    OR (disposition = 'quarantined' AND job_id IS NULL AND reason IS NOT NULL)
  )
);
CREATE INDEX ingress_quarantine ON pghelm.ingress_event (disposition, staged_at)
  WHERE disposition = 'quarantined';
