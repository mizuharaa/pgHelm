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
    maxBatchEvents: Number(env.MAX_BATCH_EVENTS ?? 1000), pollMs: Number(env.DISPATCH_POLL_MS ?? 100),
  });
  if (!parsed.success) throw new Error('Invalid dispatcher configuration: explicit SOURCE_GENERATION and bounded settings required');
  return parsed.data;
}
