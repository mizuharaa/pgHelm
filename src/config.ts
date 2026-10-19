import { z } from 'zod';

export function validateLocalDatabaseUrl(value: string): string {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.pathname !== '/pghelm' || url.search || url.hash || !url.username || !url.password) {
    throw new Error('Use an explicit local pghelm database URL without query parameters');
  }
  return value;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = z.object({
    DATABASE_URL: z.string().min(1),
    QUEUE_NAME: z.string().regex(/^[a-z][a-z0-9_]{0,56}$/).default('pghelm_demo'),
    CONSUMER_NAME: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/).default('pghelm_demo_consumer'),
    POOL_MAX: z.coerce.number().int().min(1).max(16).default(4),
    DISPATCH_QUEUE: z.string().regex(/^[a-z][a-z0-9_]{0,56}$/).default('pghelm_jobs'),
    DISPATCH_CONSUMER: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/).default('pghelm_dispatch'),
  }).safeParse(env);
  if (!parsed.success) throw new Error('Invalid configuration: set DATABASE_URL and valid queue, consumer, and pool bounds');
  if (parsed.data.QUEUE_NAME === parsed.data.DISPATCH_QUEUE || parsed.data.CONSUMER_NAME === parsed.data.DISPATCH_CONSUMER) {
    throw new Error('Smoke and dispatch queue/consumer names must differ');
  }
  return {
    databaseUrl: validateLocalDatabaseUrl(parsed.data.DATABASE_URL),
    queue: parsed.data.QUEUE_NAME,
    consumer: parsed.data.CONSUMER_NAME,
    poolMax: parsed.data.POOL_MAX,
  };
}

export const dispatchConfigSchema = z.object({
  queue: z.string().regex(/^[a-z][a-z0-9_]{0,56}$/),
  consumer: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
  generation: z.uuid(), shardCount: z.number().int().min(1).max(4096),
  maxBatchEvents: z.number().int().min(1).max(1000),
  pollMs: z.number().int().min(10).max(60_000),
});
export type DispatchConfig = z.infer<typeof dispatchConfigSchema>;

export function readDispatchConfig(env: NodeJS.ProcessEnv = process.env): DispatchConfig {
  readConfig(env);
  const parsed = dispatchConfigSchema.safeParse({
    queue: env.DISPATCH_QUEUE ?? 'pghelm_jobs', consumer: env.DISPATCH_CONSUMER ?? 'pghelm_dispatch',
    generation: env.SOURCE_GENERATION, shardCount: Number(env.SHARD_COUNT ?? 16),
    maxBatchEvents: Number(env.MAX_BATCH_EVENTS ?? 500), pollMs: Number(env.DISPATCH_POLL_MS ?? 100),
  });
  if (!parsed.success) throw new Error('Invalid dispatcher configuration: explicit SOURCE_GENERATION and bounded settings required');
  return parsed.data;
}

export const workerConfigSchema = z.object({
  databaseUrl: z.string().min(1), poolMax: z.number().int().min(1).max(16),
  shardId: z.number().int().min(0).max(4095),
  ttlMs: z.number().int().min(100).max(60_000), renewMs: z.number().int().min(10).max(20_000),
}).refine(value => value.renewMs * 3 <= value.ttlMs);
export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export function readWorkerConfig(shardId: string | undefined, env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = workerConfigSchema.safeParse({
    databaseUrl: env.WORKER_DATABASE_URL, poolMax: Number(env.POOL_MAX ?? 4),
    shardId: shardId === undefined || shardId.trim() === '' ? NaN : Number(shardId),
    ttlMs: Number(env.LEASE_TTL_MS ?? 15_000), renewMs: Number(env.LEASE_RENEW_MS ?? 5_000),
  });
  if (!parsed.success) throw new Error('Invalid worker configuration: separate WORKER_DATABASE_URL and bounded lease settings required');
  validateLocalDatabaseUrl(parsed.data.databaseUrl);
  return parsed.data;
}

export function readWorkerGroup(shards: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  const concurrency = z.coerce.number().int().min(1).max(64).parse(env.WORKER_CONCURRENCY ?? 1);
  const selected = shards?.split(',') ?? [];
  if (!selected.length || selected.length > concurrency || selected.some(id => !/^\d+$/.test(id))) {
    throw new Error('INVALID_WORKER_SHARDS');
  }
  const workers = selected.map(id => readWorkerConfig(id, env));
  if (new Set(workers.map(worker => worker.shardId)).size !== workers.length) throw new Error('INVALID_WORKER_SHARDS');
  return { concurrency, workers };
}

export const watchdogConfigSchema = z.object({
  databaseUrl: z.string().min(1), poolMax: z.number().int().min(1).max(16),
  pageSize: z.number().int().min(1).max(256), pollMs: z.number().int().min(10).max(60_000),
});
export type WatchdogConfig = z.infer<typeof watchdogConfigSchema>;

export function readWatchdogConfig(env: NodeJS.ProcessEnv = process.env): WatchdogConfig {
  const parsed = watchdogConfigSchema.safeParse({
    databaseUrl: env.WATCHDOG_DATABASE_URL, poolMax: Number(env.WATCHDOG_POOL_MAX ?? 2),
    pageSize: Number(env.WATCHDOG_PAGE_SIZE ?? 32), pollMs: Number(env.WATCHDOG_POLL_MS ?? 250),
  });
  if (!parsed.success) throw new Error('Invalid watchdog configuration: separate WATCHDOG_DATABASE_URL and bounded settings required');
  validateLocalDatabaseUrl(parsed.data.databaseUrl);
  return parsed.data;
}
