import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool, PoolClient } from 'pg';
import { pino, type Logger } from 'pino';
import { dispatchConfigSchema, type DispatchConfig } from './config.js';
import { boundTransactionTime, transaction } from './db.js';
import { validateEnvelope } from './envelope.js';
import type { Telemetry } from './telemetry.js';
import type { Span } from '@opentelemetry/api';

type Message = { msg_id: string; batch_id: string; type: string | null; payload: string | null; created_at: string | null };
type Disposition = 'accepted' | 'duplicate' | 'quarantined' | 'replayed';
type Binding = { queue_id: number; subscription_id: number; shard_count: number; routing_version: number; valid: boolean };
const identitySql = `SELECT q.queue_id, s.sub_id AS subscription_id, c.co_id AS consumer_id,
  to_regclass(q.queue_data_pfx)::oid AS queue_relation_oid, s.sub_role
  FROM pgque.queue q JOIN pgque.subscription s ON s.sub_queue=q.queue_id
  JOIN pgque.consumer c ON c.co_id=s.sub_consumer WHERE q.queue_name=$1 AND c.co_name=$2`;

export async function requireSource(client: PoolClient, config: DispatchConfig): Promise<Binding> {
  const result = await client.query<Binding>(`SELECT s.queue_id, s.subscription_id, e.shard_count, e.routing_version,
    (s.queue_name=$2 AND s.consumer_name=$3 AND s.queue_id=q.queue_id
      AND s.subscription_id=sub.sub_id AND s.consumer_id=c.co_id AND sub.sub_role='normal'
      AND s.queue_relation_oid=to_regclass(q.queue_data_pfx)::oid
      AND e.shard_count=$4 AND e.routing_version=1 AND $5>=s.initial_batch_limit) AS valid
    FROM pghelm.source s CROSS JOIN pghelm.engine e
    LEFT JOIN pgque.queue q ON q.queue_name=$2
    LEFT JOIN pgque.consumer c ON c.co_name=$3
    LEFT JOIN pgque.subscription sub ON sub.sub_queue=q.queue_id AND sub.sub_consumer=c.co_id
    WHERE s.source_generation=$1`, [config.generation, config.queue, config.consumer, config.shardCount, config.maxBatchEvents]);
  if (result.rowCount !== 1 || result.rows[0]?.valid !== true) throw new Error('SOURCE_BINDING_MISMATCH');
  return result.rows[0];
}

export async function provisionSource(pool: Pool, input: DispatchConfig): Promise<void> {
  const config = dispatchConfigSchema.parse(input);
  await transaction(pool, async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await client.query('SELECT pg_advisory_xact_lock(1346848837, 1)');
    await client.query('SELECT pg_advisory_xact_lock(1346848837, 2)');
    await client.query('INSERT INTO pghelm.engine(shard_count) VALUES($1) ON CONFLICT DO NOTHING', [config.shardCount]);
    const engine = await client.query('SELECT shard_count, routing_version FROM pghelm.engine');
    if (engine.rows[0]?.shard_count !== config.shardCount || engine.rows[0]?.routing_version !== 1) throw new Error('ENGINE_CONFIG_MISMATCH');
    await client.query(`INSERT INTO pghelm.shard(shard_id,shard_count,routing_version)
      SELECT generate_series(0,shard_count-1),shard_count,routing_version FROM pghelm.engine
      ON CONFLICT DO NOTHING`);
    if ((await client.query('SELECT 1 FROM pghelm.source WHERE source_generation=$1', [config.generation])).rowCount) {
      await requireSource(client, config);
      return;
    }
    const created = await client.query('SELECT pgque.create_queue($1) AS created', [config.queue]);
    if (created.rows[0]?.created !== 1) throw new Error('Existing queue cannot be adopted; preserve it for operator reconciliation');
    await client.query('SELECT pgque.subscribe($1,$2)', [config.queue, config.consumer]);
    const threshold = Math.max(1, Math.min(500, Math.floor(config.maxBatchEvents / 2)));
    await client.query("SELECT pgque.set_queue_config($1,'ticker_max_count',$2)", [config.queue, String(threshold)]);
    const identity = (await client.query(identitySql, [config.queue, config.consumer])).rows[0]!;
    if (identity.sub_role !== 'normal') throw new Error('Normal subscription required');
    await client.query(`INSERT INTO pghelm.source(source_generation,queue_name,consumer_name,queue_id,
      subscription_id,consumer_id,queue_relation_oid,initial_batch_limit,ticker_max_count)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [config.generation, config.queue, config.consumer,
      identity.queue_id, identity.subscription_id, identity.consumer_id, identity.queue_relation_oid, config.maxBatchEvents, threshold]);
  });
}

export class DispatchFailure extends Error {
  readonly sqlstate: string;
  readonly availability: boolean;
  readonly fingerprint: string;
  readonly fatal: boolean;
  readonly reason: string;
  constructor(readonly stage: string, readonly window: string | null, error: unknown) {
    super(`Dispatch failed at ${stage}; transaction outcome requires reconciliation`);
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    this.sqlstate = /^[0-9A-Z]{5}$/.test(code) ? code : 'XX000';
    this.availability = /^(08|57P0[123]$|53300$|ECONN|EPIPE$|ETIMEDOUT$|ENET|EHOST)/.test(code)
      || (error instanceof Error && /connection (terminated|closed)|client.*not queryable/i.test(error.message));
    const reasons = new Map([
      ['SOURCE_CONTENT_CONFLICT', 'SOURCE_CONTENT_CONFLICT'], ['SOURCE_BINDING_MISMATCH', 'SOURCE_BINDING_MISMATCH'],
      ['Invalid received batch identity', 'BATCH_IDENTITY'], ['Incomplete durable source coverage', 'COVERAGE'],
      ['Batch acknowledgment failed', 'ACK_FAILED'],
    ]);
    this.reason = stage === 'receive' && code === '54000' ? 'RECEIVE_OVERFLOW'
      : error instanceof Error ? reasons.get(error.message) ?? 'unclassified' : 'unclassified';
    this.fatal = ['SOURCE_BINDING_MISMATCH', 'SOURCE_CONTENT_CONFLICT', 'RECEIVE_OVERFLOW'].includes(this.reason);
    this.fingerprint = createHash('sha256').update(`${window}:${stage}:${this.sqlstate}:${this.reason}`).digest('hex').slice(0, 24);
  }
}

async function stageMessage(client: PoolClient, config: DispatchConfig, binding: Binding, message: Message): Promise<Disposition> {
  const existing = await client.query<{ same: boolean }>(`SELECT raw_payload IS NOT DISTINCT FROM $3::text
    AND raw_type IS NOT DISTINCT FROM $4::text AS same FROM pghelm.ingress_event
    WHERE source_generation=$1 AND msg_id=$2`, [config.generation, message.msg_id, message.payload, message.type]);
  if (existing.rowCount) {
    if (!existing.rows[0]?.same) throw new Error('SOURCE_CONTENT_CONFLICT');
    return 'replayed';
  }
  const parsed = validateEnvelope(message.payload);
  let reason: string | null = message.type !== 'pghelm.job' ? 'unsupported_event_type' : parsed.reason ?? null;
  let disposition: Disposition = 'quarantined';
  let jobId: string | null = null;
  if (reason === null && parsed.value) {
    const job = parsed.value;
    jobId = job.jobId.toLowerCase();
    let createdAt: string | undefined;
    await client.query('SAVEPOINT input_validation');
    try {
      // Original text is canonicalized only by PostgreSQL, never by JavaScript's number parser.
      const exact = await client.query<{ supported: boolean; created_at: string; matches: boolean[] }>(`SELECT
        (input.envelope->'schemaVersion')='1'::jsonb AS supported,
        ((input.envelope->>'createdAt')::timestamptz)::text AS created_at,
        ARRAY(SELECT job_id=(input.envelope->>'jobId')::uuid
          AND idempotency_scope=input.envelope->>'idempotencyScope'
          AND idempotency_key=input.envelope->>'idempotencyKey' AND envelope=input.envelope
          FROM pghelm.job WHERE job_id=(input.envelope->>'jobId')::uuid
          OR (idempotency_scope=input.envelope->>'idempotencyScope'
            AND idempotency_key=input.envelope->>'idempotencyKey')) AS matches
        FROM (SELECT $1::jsonb AS envelope) input`, [message.payload]);
      createdAt = exact.rows[0]!.created_at;
      if (!exact.rows[0]?.supported) reason = 'unsupported_schema_version';
      else {
        const matches = exact.rows[0]!.matches;
        if (matches.length === 0) disposition = 'accepted';
        else if (matches.length === 1 && matches[0]) disposition = 'duplicate';
        else reason = 'logical_identity_conflict';
      }
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
      if (!['22P02', '22P05', '22003', '22007'].includes(String(code))) throw error;
      await client.query('ROLLBACK TO SAVEPOINT input_validation');
      reason = code === '22007' ? 'input_conversion_22007' : `jsonb_conversion_${String(code)}`;
    }
    await client.query('RELEASE SAVEPOINT input_validation');
    if (reason === null && disposition === 'accepted') {
      const shard = createHash('sha256').update(job.groupingKey ?? jobId, 'utf8').digest().readUInt32BE(0) % binding.shard_count;
      await client.query(`WITH inserted_job AS (INSERT INTO pghelm.job(job_id,idempotency_scope,idempotency_key,job_type,schema_version,
        grouping_key,shard_count,routing_version,shard_id,producer_created_at,envelope)
        VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,$10::timestamptz,$9::text::jsonb) RETURNING job_id)
        INSERT INTO pghelm.ingress_event(source_generation,msg_id,batch_id,raw_payload,raw_type,
          source_created_at,disposition,job_id,reason)
        SELECT $11,$12,$13,$9,$14,$15,'accepted',job_id,NULL FROM inserted_job`,
      [jobId, job.idempotencyScope, job.idempotencyKey, job.jobType, job.groupingKey ?? null,
        binding.shard_count, binding.routing_version, shard, message.payload, createdAt,
        config.generation, message.msg_id, message.batch_id, message.type, message.created_at]);
      return 'accepted';
    }
  }
  if (reason !== null) { disposition = 'quarantined'; jobId = null; }
  await client.query(`INSERT INTO pghelm.ingress_event(source_generation,msg_id,batch_id,raw_payload,raw_type,
    source_created_at,disposition,job_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [config.generation, message.msg_id, message.batch_id, message.payload, message.type, message.created_at, disposition, jobId, reason]);
  return disposition;
}

export async function dispatchOnce(pool: Pool, input: DispatchConfig, telemetry?: Telemetry) {
  const config = dispatchConfigSchema.parse(input);
  const started = performance.now();
  const spans: Span[] = [];
  let stage = 'connect';
  let window: string | null = null;
  try {
    const result = await transaction(pool, async client => {
      await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await client.query("SET LOCAL DateStyle = 'ISO'; SET LOCAL TimeZone = 'UTC'");
      await boundTransactionTime(client);
      const counts = { received: 0, accepted: 0, duplicate: 0, quarantined: 0, replayed: 0 };
      stage = 'gate';
      const gate = await client.query('SELECT pg_try_advisory_xact_lock(1346848837,2) AS locked');
      if (!gate.rows[0]?.locked) return { status: 'busy', ...counts };
      stage = 'binding';
      const binding = await requireSource(client, config);
      stage = 'allocate';
      const batch = (await client.query<{ batch_id: string | null; prev_tick_id: string; cur_tick_id: string | null }>(
        'SELECT batch_id,prev_tick_id,cur_tick_id FROM pgque.next_batch_info($1,$2)', [config.queue, config.consumer])).rows[0]!;
      if (batch.batch_id !== null) window = `${config.generation}/${binding.queue_id}/${binding.subscription_id}/${batch.prev_tick_id}/${batch.cur_tick_id}`;
      stage = 'binding';
      await requireSource(client, config);
      if (batch.batch_id === null) return { status: 'idle', ...counts };
      stage = 'receive';
      // shortcut: bounded complete batches materialize in memory; streaming needs a separately reviewed protocol.
      const messages = (await client.query<Message>(`SELECT msg_id,batch_id,type,payload,created_at::text
        FROM pgque.receive($1,$2,$3)`, [config.queue, config.consumer, config.maxBatchEvents])).rows;
      stage = 'binding';
      await requireSource(client, config);
      stage = 'stage';
      if (new Set(messages.map(message => message.msg_id)).size !== messages.length
        || messages.some(message => message.batch_id !== batch.batch_id)) throw new Error('Invalid received batch identity');
      messages.sort((a, b) => BigInt(a.msg_id) < BigInt(b.msg_id) ? -1 : BigInt(a.msg_id) > BigInt(b.msg_id) ? 1 : 0);
      for (const message of messages) {
        if (telemetry) {
          const job = validateEnvelope(message.payload).value;
          const span = telemetry.startSpan('dispatcher.receive_stage_ack', {
            'source.event_id': message.msg_id, 'source.generation': config.generation,
            ...(job ? { 'job.id': job.jobId } : {}),
          }, typeof job?.traceparent === 'string' ? job.traceparent : undefined);
          spans.push(span);
        }
        counts[await stageMessage(client, config, binding, message)]++;
      }
      counts.received = messages.length;
      if (messages.length === 0) return { status: 'idle', ...counts };
      const coverage = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM pghelm.ingress_event
        WHERE source_generation=$1 AND msg_id=ANY($2::bigint[])`, [config.generation, messages.map(message => message.msg_id)]);
      if (coverage.rows[0]?.n !== messages.length) throw new Error('Incomplete durable source coverage');
      stage = 'ack';
      const ack = await client.query<{ acknowledged: number }>('SELECT pgque.ack($1) AS acknowledged', [batch.batch_id]);
      if (ack.rows[0]?.acknowledged !== 1) throw new Error('Batch acknowledgment failed');
      stage = 'commit';
      return { status: 'committed', ...counts };
    });
    if (result.status === 'committed') {
      telemetry?.event('dispatch_committed');
      telemetry?.event('jobs_dispatched', result.accepted);
      telemetry?.event('quarantined', result.quarantined);
    }
    for (const span of spans) span.setStatus({ code: 1 });
    return result;
  } catch (error) {
    telemetry?.event('dispatch_failed');
    for (const span of spans) span.setStatus({ code: 2, message: 'transaction_outcome_unconfirmed' });
    throw new DispatchFailure(stage, window, error);
  } finally {
    for (const span of spans) span.end();
    telemetry?.duration('dispatch_transaction', (performance.now() - started) / 1000);
  }
}

export async function runDispatcher(pool: Pool, config: DispatchConfig, signal: AbortSignal, logger: Logger = pino(), telemetry?: Telemetry): Promise<void> {
  let previousWindow: string | null = null;
  let windowFailures = 0;
  let unavailable = 0;
  while (!signal.aborted) {
    let pause = config.pollMs;
    try {
      const result = await dispatchOnce(pool, config, telemetry);
      if (result.status !== 'busy') { previousWindow = null; windowFailures = 0; unavailable = 0; }
      if (result.status === 'committed') logger.info({ generation: config.generation, ...result }, 'Batch handoff committed');
    } catch (error) {
      if (!(error instanceof DispatchFailure)) throw error;
      if (error.window !== null) {
        windowFailures = error.window === previousWindow ? windowFailures + 1 : 1;
        previousWindow = error.window;
      }
      const halting = error.fatal || windowFailures >= 3 || (error.window === null && !error.availability);
      logger.error({ stage: error.stage, window: error.window, sqlstate: error.sqlstate, reason: error.reason,
        fatal: error.fatal, halting, fingerprint: error.fingerprint, windowFailures }, 'Dispatch transaction failed');
      if (halting) throw error;
      if (error.availability) pause = Math.max(pause, Math.min(30_000, 1000 * 2 ** Math.min(unavailable++, 5)));
    }
    try { await delay(pause, undefined, { signal }); }
    catch (error) { if (!signal.aborted) throw error; }
  }
}

export async function publishDemo(pool: Pool, config: DispatchConfig, count: number, telemetry?: Telemetry) {
  if (!Number.isInteger(count) || count < 1 || count > Math.min(100, config.maxBatchEvents)) throw new Error('Demo count must be within the configured bounded range');
  const span = telemetry?.startSpan('producer.enqueue');
  try { return await transaction(pool, async client => {
    await requireSource(client, config);
    const published: { jobId: string; sourceId: string }[] = [];
    for (let index = 0; index < count; index++) {
      const jobId = randomUUID();
      const raw = JSON.stringify({ jobId, jobType: 'demo.text', schemaVersion: 1,
        idempotencyScope: 'demo', idempotencyKey: jobId, createdAt: new Date().toISOString(),
        ...(span && telemetry ? { traceparent: telemetry.traceparent(span) } : {}), payload: { text: `Demo job ${index + 1}` } });
      if (validateEnvelope(raw).reason) throw new Error('Demo envelope invalid');
      await client.query('SELECT $1::jsonb', [raw]);
      const result = await client.query<{ id: string }>("SELECT pgque.send($1,'pghelm.job',$2::text) AS id", [config.queue, raw]);
      published.push({ jobId, sourceId: result.rows[0]!.id });
    }
    await requireSource(client, config);
    return published;
  }); } catch (error) {
    span?.setStatus({ code: 2, message: 'transaction_outcome_unconfirmed' }); throw error;
  } finally { span?.end(); }
}
