import type { Pool } from 'pg';
import { z } from 'zod';
import { boundTransactionTime, transaction } from './db.js';
import type { Envelope } from './envelope.js';

const identity = z.object({ shardId: z.number().int().min(0).max(4095), owner: z.uuid() });
const token = identity.extend({ epoch: z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine(value => BigInt(value) <= 9223372036854775807n) });
const ttl = z.number().int().min(100).max(60_000);
export type LeaseToken = z.infer<typeof token>;
export type Lease = LeaseToken & { expiresAt: string };
export type Acquisition = (Lease & { status: 'acquired' | 'taken_over' | 'already_owned' }) | { status: 'unavailable' };
export type Start = { status: 'idle' } | { status: 'waiting'; jobId: string; nextAttemptAt: string }
  | { status: 'terminalized'; jobId: string; attemptId: string; errorCode: 'LEASE_EXPIRED' } | {
  status: 'started' | 'already_started'; jobId: string; attemptId: string; attemptNo: number; epoch: string; envelope: Envelope;
};
export type Completion = { status: 'completed' | 'already_completed'; jobId: string; attemptId: string };
const failureCode = z.enum(['HANDLER_ERROR', 'HANDLER_TIMEOUT']);
export type FailureCode = z.infer<typeof failureCode>;
export type Failure = { status: 'retry_scheduled' | 'terminal_failed' | 'already_failed'; jobId: string;
  attemptId: string; terminal: boolean; nextAttemptAt: string | null; errorCode: FailureCode };

async function transition<T>(pool: Pool, sql: string, values: unknown[]): Promise<T> {
  return transaction(pool, async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await client.query("SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '5s'");
    await boundTransactionTime(client);
    return (await client.query<{ value: T }>(sql, values)).rows[0]!.value;
  });
}

export async function acquireLease(pool: Pool, shardId: number, owner: string, ttlMs: number): Promise<Acquisition> {
  identity.parse({ shardId, owner });
  ttl.parse(ttlMs);
  return transition(pool, 'SELECT pghelm.acquire_lease($1,$2,$3) AS value', [shardId, owner, ttlMs]);
}

export async function renewLease(pool: Pool, input: LeaseToken, ttlMs: number): Promise<Lease & { status: 'renewed' }> {
  const lease = token.parse(input);
  ttl.parse(ttlMs);
  return transition(pool, 'SELECT pghelm.renew_lease($1,$2,$3,$4) AS value', [lease.shardId, lease.owner, lease.epoch, ttlMs]);
}

export async function releaseLease(pool: Pool, input: LeaseToken): Promise<{ status: 'released'; epoch: string }> {
  const lease = token.parse(input);
  return transition(pool, 'SELECT pghelm.release_lease($1,$2,$3) AS value', [lease.shardId, lease.owner, lease.epoch]);
}

export async function startAttempt(pool: Pool, input: LeaseToken, attemptId: string): Promise<Start> {
  const lease = token.parse(input);
  z.uuid().parse(attemptId);
  return transition(pool, 'SELECT pghelm.start_attempt($1,$2,$3,$4) AS value', [lease.shardId, lease.owner, lease.epoch, attemptId]);
}

export async function completeAttempt(pool: Pool, input: LeaseToken, attemptId: string): Promise<Completion> {
  const lease = token.parse(input);
  z.uuid().parse(attemptId);
  return transition(pool, 'SELECT pghelm.complete_attempt($1,$2,$3,$4) AS value', [lease.shardId, lease.owner, lease.epoch, attemptId]);
}

export async function failAttempt(pool: Pool, input: LeaseToken, attemptId: string, errorCode: FailureCode): Promise<Failure> {
  const lease = token.parse(input);
  z.uuid().parse(attemptId);
  failureCode.parse(errorCode);
  return transition(pool, 'SELECT pghelm.fail_attempt($1,$2,$3,$4,$5) AS value',
    [lease.shardId, lease.owner, lease.epoch, attemptId, errorCode]);
}

// This read reconciles durable facts; it does not authorize executing or completing work.
export async function inspectAttempt(pool: Pool, attemptId: string) {
  z.uuid().parse(attemptId);
  return (await pool.query(`SELECT a.attempt_id,a.job_id,a.shard_id,a.owner,a.epoch::text,a.attempt_no,
    o.kind AS outcome,o.reason_code,o.next_attempt_at,t.kind AS terminal_kind,t.job_id AS terminal_job_id FROM pghelm.attempt a
    LEFT JOIN pghelm.attempt_outcome o USING(attempt_id) LEFT JOIN pghelm.terminal t USING(attempt_id)
    WHERE a.attempt_id=$1`, [attemptId])).rows[0] ?? null;
}

export async function requireWorkerPrivileges(pool: Pool): Promise<void> {
  const result = await pool.query<{ unsafe: boolean }>(`SELECT
    (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
    OR has_schema_privilege(current_user,'pghelm','CREATE')
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pgque_reader','pgque_writer','pgque_admin')
      AND pg_has_role(current_user,oid,'MEMBER'))
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='pghelm'
      AND (pg_has_role(current_user,c.relowner,'MEMBER')
        OR CASE WHEN c.relkind IN ('r','p') THEN has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES')
          WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,UPDATE') ELSE false END))
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='pghelm'
      AND pg_has_role(current_user,p.proowner,'MEMBER')) AS unsafe`);
  if (result.rows[0]?.unsafe !== false) throw new Error('WORKER_PRIVILEGES_TOO_BROAD');
}
