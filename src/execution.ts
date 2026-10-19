import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import { pino, type Logger } from 'pino';
import { z } from 'zod';
import { workerConfigSchema, type WorkerConfig } from './config.js';
import { validateEnvelope } from './envelope.js';
import type { HandlerRegistry } from './handlers.js';
import { acquireLease, renewLease, releaseLease, startAttempt, completeAttempt, failAttempt,
  inspectAttempt, requireWorkerPrivileges, type Lease, type Start } from './leases.js';

export type ExecutionConfig = WorkerConfig & { pollMs?: number; handlerTimeoutMs?: number };
const settings = z.object({ pollMs: z.number().int().min(10).max(60_000).default(100),
  handlerTimeoutMs: z.number().int().min(10).max(300_000).default(30_000) });

async function pause(milliseconds: number, signal: AbortSignal) {
  try { await delay(milliseconds, undefined, { signal }); }
  catch (error) { if (!signal.aborted) throw error; }
}

export async function runExecutionWorker(pool: Pool, input: ExecutionConfig, handlers: HandlerRegistry,
  signal: AbortSignal, logger: Logger = pino()): Promise<void> {
  const config = { ...workerConfigSchema.parse(input), ...settings.parse(input) };
  await requireWorkerPrivileges(pool);
  const privileges = await pool.query<{ allowed: boolean }>(`SELECT bool_and(has_function_privilege(current_user, signature, 'EXECUTE')) allowed
    FROM unnest(ARRAY[
      'pghelm.acquire_lease(integer,uuid,integer)', 'pghelm.renew_lease(integer,uuid,bigint,integer)',
      'pghelm.release_lease(integer,uuid,bigint)', 'pghelm.start_attempt(integer,uuid,bigint,uuid)',
      'pghelm.complete_attempt(integer,uuid,bigint,uuid)', 'pghelm.fail_attempt(integer,uuid,bigint,uuid,text)'
    ]) AS required(signature)`);
  if (privileges.rows[0]?.allowed !== true) throw new Error('WORKER_PRIVILEGES_MISSING');
  const owner = randomUUID();
  let lease: Lease | undefined;
  while (!signal.aborted && !lease) {
    const acquired = await acquireLease(pool, config.shardId, owner, config.ttlMs);
    if (acquired.status !== 'unavailable') lease = acquired;
    else await pause(config.pollMs, signal);
  }
  if (!lease) return;
  const owned = lease;
  logger.info({ shardId: owned.shardId, owner, epoch: owned.epoch }, 'Execution lease acquired');
  const heartbeatStop = new AbortController();
  const leaseLost = new AbortController();
  const stopping = AbortSignal.any([signal, leaseLost.signal]);
  let heartbeatError: unknown;
  let active: { jobId: string; attemptId: string } | undefined;
  let cleanExit = false;
  let finalization: Promise<void> | undefined;
  let renewal: Promise<void> = Promise.resolve();
  const heartbeat = (async () => {
    while (!heartbeatStop.signal.aborted) {
      await pause(config.renewMs, heartbeatStop.signal);
      // A due renewal waits for finalization; it must not lose an entire interval.
      while (finalization) await finalization;
      if (!heartbeatStop.signal.aborted) {
        renewal = renewLease(pool, owned, config.ttlMs).then(() => undefined).catch((error: unknown) => {
          heartbeatError = error; leaseLost.abort();
        });
        await renewal;
        if (leaseLost.signal.aborted) break;
      }
    }
  })().catch((error: unknown) => { heartbeatError = error; leaseLost.abort(); });

  try {
    while (!stopping.aborted) {
      const attemptId = randomUUID();
      let start: Start;
      try { start = await startAttempt(pool, owned, attemptId); }
      catch (error) {
        // Only this invocation knows this token has never reached a handler.
        const observed = await inspectAttempt(pool, attemptId).catch(() => { throw error; });
        if (stopping.aborted || !observed || observed.owner !== owner || observed.epoch !== owned.epoch
          || observed.shard_id !== owned.shardId || observed.outcome !== null) throw error;
        start = await startAttempt(pool, owned, attemptId);
      }
      if (start.status === 'idle' || start.status === 'waiting' || start.status === 'terminalized') {
        if (start.status === 'terminalized') logger.error({ shardId: owned.shardId, owner, epoch: owned.epoch,
          jobId: start.jobId, attemptId: start.attemptId, reason: start.errorCode }, 'Job terminally failed');
        await pause(config.pollMs, stopping);
        continue;
      }
      active = { jobId: start.jobId, attemptId };
      logger.info({ shardId: owned.shardId, owner, epoch: owned.epoch, ...active,
        attemptNo: start.attemptNo }, 'Attempt authorized');
      if (stopping.aborted) break;
      const parsed = validateEnvelope(JSON.stringify(start.envelope));
      if (!parsed.value || parsed.value.jobId.toLowerCase() !== start.jobId) throw new Error('EXECUTION_ENVELOPE_INVALID');
      const envelope = parsed.value;
      const handler = handlers[envelope.jobType];
      let failure: 'HANDLER_ERROR' | 'HANDLER_TIMEOUT' | undefined;
      let handlerSucceeded = false;
      if (!handler) {
        failure = 'HANDLER_ERROR';
        logger.warn({ shardId: owned.shardId, owner, epoch: owned.epoch, ...active,
          reason: 'unknown_handler' }, 'Handler unavailable');
      } else {
        const timeout = new AbortController();
        const timerStop = new AbortController();
        const handlerSignal = AbortSignal.any([stopping, timeout.signal]);
        const timer = pause(config.handlerTimeoutMs, timerStop.signal).then(() => {
          if (!timerStop.signal.aborted) timeout.abort();
        });
        let abort!: () => void;
        const interrupted = new Promise<'interrupted'>(resolve => {
          abort = () => resolve('interrupted');
          handlerSignal.addEventListener('abort', abort, { once: true });
          if (handlerSignal.aborted) abort();
        });
        const invocation = Promise.resolve().then(async () => {
          handlerSignal.throwIfAborted();
          await handler(envelope.payload, { signal: handlerSignal, jobId: start.jobId, attemptId,
            attemptNo: start.attemptNo, idempotencyScope: envelope.idempotencyScope,
            idempotencyKey: envelope.idempotencyKey });
        }).then(() => 'success' as const, () => 'failed' as const);
        try {
          let result = await Promise.race([invocation, interrupted]);
          if (result === 'interrupted') {
            // A Promise cannot forcibly stop user code. Never schedule its replacement in this worker.
            const drained = await Promise.race([invocation, delay(1000).then(() => 'unsettled' as const)]);
            if (leaseLost.signal.aborted) break;
            if (drained === 'unsettled') {
              if (signal.aborted) break;
              throw new Error('HANDLER_DID_NOT_STOP');
            }
            result = drained;
          }
          handlerSucceeded = result === 'success' && !timeout.signal.aborted;
          if (leaseLost.signal.aborted || (signal.aborted && !handlerSucceeded)) break;
          failure = timeout.signal.aborted ? 'HANDLER_TIMEOUT' : result === 'failed' ? 'HANDLER_ERROR' : undefined;
        } finally {
          timerStop.abort();
          handlerSignal.removeEventListener('abort', abort);
          await timer;
        }
      }
      // Drain the current renewal before finalization; never queue acceptance behind a failing heartbeat.
      let finalized!: () => void;
      finalization = new Promise<void>(resolve => { finalized = resolve; });
      let terminalFailure = false;
      try {
        await renewal;
        if (leaseLost.signal.aborted || (signal.aborted && !handlerSucceeded)) break;
        try {
          if (failure) terminalFailure = (await failAttempt(pool, owned, attemptId, failure)).terminal;
          else await completeAttempt(pool, owned, attemptId);
        } catch (error) {
          // A DB error is never a handler failure. Inspect the exact durable resolution once.
          const observed = await inspectAttempt(pool, attemptId).catch(() => { throw error; });
          const matches = observed?.owner === owner && observed?.epoch === owned.epoch
            && observed?.shard_id === owned.shardId;
          if (!matches || (failure ? observed.reason_code !== failure || observed.outcome !== 'failure'
            : observed.outcome !== 'success' || observed.terminal_kind !== 'success')) throw error;
          terminalFailure = observed.terminal_kind === 'failure';
        }
      } finally { finalization = undefined; finalized(); }
      active = undefined;
      logger.info({ shardId: owned.shardId, owner, epoch: owned.epoch, jobId: start.jobId, attemptId,
        reason: failure ?? 'success', terminalFailure }, 'Attempt resolved');
    }
    cleanExit = true;
  } finally {
    heartbeatStop.abort();
    await heartbeat;
    if (active) logger.warn({ shardId: owned.shardId, owner, epoch: owned.epoch, ...active,
      reason: 'ACTIVE_ATTEMPT_LEFT_UNRESOLVED' }, 'Execution stopped with unresolved attempt');
    if (cleanExit && !active && !leaseLost.signal.aborted) await releaseLease(pool, owned);
  }
  if (leaseLost.signal.aborted) throw heartbeatError;
}
