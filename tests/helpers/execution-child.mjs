import { Pool } from 'pg';
import { pino } from 'pino';
import { createPool } from '../../dist/db.js';
import { runExecutionWorker } from '../../dist/execution.js';

const worker = createPool(process.env.WORKER_DATABASE_URL, { max: 2 });
const effect = new Pool({ connectionString: process.env.EFFECT_DATABASE_URL, max: 1 });
const stop = new AbortController();
process.on('message', () => stop.abort());
try {
  await runExecutionWorker(worker, { databaseUrl: process.env.WORKER_DATABASE_URL, poolMax: 2,
    shardId: Number(process.env.TEST_SHARD), ttlMs: 1000, renewMs: 200, pollMs: 20,
    handlerTimeoutMs: 60000 }, { 'demo.text': async (_payload, context) => {
    if (process.env.CRASH_WINDOW === 'before') {
      process.send({ event: 'before_effect' });
      await new Promise(() => undefined);
    }
    await effect.query(`INSERT INTO public.execution_effect(scope,key) VALUES($1,$2) ON CONFLICT DO NOTHING`,
      [context.idempotencyScope, context.idempotencyKey]);
    process.send({ event: 'after_effect' });
    if (process.env.CRASH_WINDOW === 'after') await new Promise(() => undefined);
  } }, stop.signal, pino({ level: 'silent' }));
} finally {
  await worker.end(); await effect.end();
  if (process.connected) process.disconnect();
}
