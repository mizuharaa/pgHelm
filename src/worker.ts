import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import { pino, type Logger } from 'pino';
import { workerConfigSchema, type WorkerConfig } from './config.js';
import { acquireLease, releaseLease, renewLease, requireWorkerPrivileges, type Lease } from './leases.js';

export async function runLeaseWorker(pool: Pool, input: WorkerConfig, signal: AbortSignal, logger: Logger = pino()) {
  const config = workerConfigSchema.parse(input);
  await requireWorkerPrivileges(pool);
  const owner = randomUUID();
  let lease: Lease | undefined;
  logger.info({ owner, shardId: config.shardId }, 'Lease worker started; no job handlers');
  while (!signal.aborted) {
    // A failed/ambiguous transition escapes: expiry arbitrates; local state never authorizes more work.
    if (lease) {
      lease = await renewLease(pool, lease, config.ttlMs);
      logger.info({ owner, shardId: lease.shardId, epoch: lease.epoch }, 'Lease renewed');
    } else {
      const acquired = await acquireLease(pool, config.shardId, owner, config.ttlMs);
      if (acquired.status !== 'unavailable') lease = acquired;
      logger.info({ owner, shardId: config.shardId, status: acquired.status,
        epoch: lease?.epoch }, 'Lease acquisition checked');
    }
    try { await delay(config.renewMs, undefined, { signal }); }
    catch (error) { if (!signal.aborted) throw error; }
  }
  if (lease) {
    const released = await releaseLease(pool, lease);
    logger.info({ owner, shardId: lease.shardId, epoch: released.epoch }, 'Lease released');
  }
}
