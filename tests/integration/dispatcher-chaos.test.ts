import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { type Pool, type PoolClient, type QueryResult } from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DispatchConfig } from '../../src/config.js';
import { createPool } from '../../src/db.js';
import { DispatchFailure, dispatchOnce, provisionSource, runDispatcher } from '../../src/dispatcher.js';
import { migrate } from '../../src/migrate.js';
import { createCommitResponseLossProxy } from '../helpers/commit-proxy.js';

const image = 'postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826';
type Hook = (client: PoolClient, sql: string, execute: () => Promise<QueryResult>) => Promise<QueryResult>;
type Published = { config: DispatchConfig; jobIds: string[]; sourceIds: string[] };
type FailureLog = { window: string | null; windowFailures: number; sqlstate: string; stage: string; msg: string };
let container: StartedPostgreSqlContainer | undefined;
let pool: Pool;
let observer: Pool;

// Intercept control boundaries only: every query/result/lock still belongs to real PostgreSQL.
function intercept(target: Pool, hook: Hook): Pool {
  return new Proxy(target, {
    get(targetPool, property) {
      if (property === 'connect') return async () => {
        const client = await targetPool.connect();
        return new Proxy(client, {
          get(targetClient, key) {
            if (key === 'query') return (sql: string, values?: unknown[]) => hook(targetClient, sql, () => targetClient.query(sql, values));
            const value = Reflect.get(targetClient, key);
            return typeof value === 'function' ? value.bind(targetClient) : value;
          },
        });
      };
      const value = Reflect.get(targetPool, property);
      return typeof value === 'function' ? value.bind(targetPool) : value;
    },
  });
}

beforeAll(async () => {
  container = await new PostgreSqlContainer(image).start();
  pool = createPool(container.getConnectionUri(), { max: 2 });
  observer = createPool(container.getConnectionUri(), { max: 2 });
  await migrate(pool);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  await observer?.end();
  await container?.stop();
}, 30_000);

async function publish(count = 3): Promise<Published> {
  const suffix = randomUUID().replaceAll('-', '');
  const config: DispatchConfig = { queue: `chaos_${suffix}`, consumer: `consumer_${suffix}`,
    generation: randomUUID(), shardCount: 16, maxBatchEvents: 100, pollMs: 10 };
  await provisionSource(pool, config);
  const jobIds: string[] = [];
  const sourceIds: string[] = [];
  for (let index = 0; index < count; index++) {
    const jobId = randomUUID();
    jobIds.push(jobId);
    const raw = JSON.stringify({ jobId, jobType: 'demo.text', schemaVersion: 1,
      idempotencyScope: config.generation, idempotencyKey: jobId, createdAt: '2026-10-18T00:00:00.000Z', payload: { text: `job ${index}` } });
    sourceIds.push((await observer.query<{ id: string }>("SELECT pgque.send($1,'pghelm.job',$2::text) AS id", [config.queue, raw])).rows[0]!.id);
  }
  await observer.query('SELECT pgque.force_tick($1)', [config.queue]);
  expect((await observer.query('SELECT pgque.ticker($1) AS id', [config.queue])).rows[0]?.id).not.toBeNull();
  return { config, jobIds, sourceIds };
}

async function position(config: DispatchConfig) {
  return (await observer.query('SELECT last_tick,current_batch,next_tick FROM pgque.get_consumer_info($1,$2)', [config.queue, config.consumer])).rows[0];
}

async function noHandoff(published: Published) {
  expect((await observer.query('SELECT 1 FROM pghelm.ingress_event WHERE source_generation=$1', [published.config.generation])).rowCount).toBe(0);
  expect((await observer.query('SELECT 1 FROM pghelm.job WHERE job_id=ANY($1::uuid[])', [published.jobIds])).rowCount).toBe(0);
}

async function completeHandoff(published: Published) {
  const receipts = (await observer.query<{ msg_id: string; job_id: string; disposition: string }>(
    `SELECT e.msg_id::text,e.job_id::text,e.disposition FROM pghelm.ingress_event e
     JOIN pghelm.job j USING(job_id) WHERE e.source_generation=$1`, [published.config.generation])).rows;
  expect(receipts.map(row => row.msg_id).sort()).toEqual([...published.sourceIds].sort());
  expect(receipts.map(row => row.job_id).sort()).toEqual([...published.jobIds].sort());
  expect(receipts.every(row => row.disposition === 'accepted')).toBe(true);
  expect((await position(published.config)).current_batch).toBeNull();
}

async function terminate(client: PoolClient) {
  const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
  const terminated = once(client, 'error');
  expect((await observer.query('SELECT pg_terminate_backend($1) AS killed', [pid])).rows[0]?.killed).toBe(true);
  await terminated;
}

function capture(controller?: AbortController) {
  const failures: FailureLog[] = [];
  const errorTimes: number[] = [];
  const logger = pino({}, { write(line: string) {
    const entry = JSON.parse(line) as FailureLog;
    if (entry.msg === 'Dispatch transaction failed') { failures.push(entry); errorTimes.push(performance.now()); }
    if (entry.msg === 'Batch handoff committed') controller?.abort();
  } });
  return { logger, failures, errorTimes };
}

describe.sequential('Slice 2 real-PostgreSQL handoff faults', () => {
  it.each(['after receive', 'partial staging', 'before ack', 'after ack'])(
    'rolls back %s without changing cursor, jobs, or receipts, then restarts', async (boundary) => {
      const published = await publish();
      const before = await position(published.config);
      let injected = false;
      const faulty = intercept(pool, async (client, sql, execute) => {
        if (!injected && boundary === 'before ack' && sql.includes('SELECT pgque.ack')) {
          injected = true;
          await client.query('SELECT 1 / 0');
        }
        const result = await execute();
        if (!injected && ((boundary === 'after receive' && sql.includes('FROM pgque.receive'))
          || (boundary === 'partial staging' && sql.startsWith('INSERT INTO pghelm.ingress_event'))
          || (boundary === 'after ack' && sql.includes('SELECT pgque.ack')))) {
          injected = true;
          if (boundary === 'partial staging') {
            expect((await client.query('SELECT count(*)::int AS n FROM pghelm.ingress_event WHERE source_generation=$1', [published.config.generation])).rows[0]?.n).toBe(1);
          }
          if (boundary === 'after ack') expect(result.rows[0]?.acknowledged).toBe(1);
          await client.query('SELECT 1 / 0');
        }
        return result;
      });
      await expect(dispatchOnce(faulty, published.config)).rejects.toMatchObject({ sqlstate: '22012' });
      expect(injected).toBe(true);
      expect(await position(published.config)).toEqual(before);
      await noHandoff(published);
      expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'committed', received: 3, accepted: 3 });
      await completeHandoff(published);
    },
  );

  it('recovers after actual backend termination during partial staging', async () => {
    const published = await publish();
    const before = await position(published.config);
    let killed = false;
    const faulty = intercept(pool, async (client, sql, execute) => {
      const result = await execute();
      if (!killed && sql.startsWith('INSERT INTO pghelm.ingress_event')) { killed = true; await terminate(client); }
      return result;
    });
    await expect(dispatchOnce(faulty, published.config)).rejects.toMatchObject({ sqlstate: '57P01', stage: 'stage' });
    expect(await position(published.config)).toEqual(before);
    await noHandoff(published);
    expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'committed', accepted: 3 });
    await completeHandoff(published);
  });

  it('rolls back an actual ack=0 response instead of accepting staged work as committed', async () => {
    const published = await publish();
    const before = await position(published.config);
    const acknowledgments: number[] = [];
    const faulty = intercept(pool, async (_client, sql, execute) => {
      if (sql.includes('SELECT pgque.ack')) {
        acknowledgments.push(Number((await execute()).rows[0]?.acknowledged));
        const repeated = await execute();
        acknowledgments.push(Number(repeated.rows[0]?.acknowledged));
        return repeated;
      }
      return execute();
    });
    await expect(dispatchOnce(faulty, published.config)).rejects.toMatchObject({ stage: 'ack' });
    expect(acknowledgments).toEqual([1, 0]);
    expect(await position(published.config)).toEqual(before);
    await noHandoff(published);
    expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'committed', accepted: 3 });
    await completeHandoff(published);
  });

  it('reconciles a committed handoff after the server COMMIT reply is lost', async () => {
    const published = await publish();
    const before = await position(published.config);
    const proxy = await createCommitResponseLossProxy({ host: container!.getHost(), port: container!.getPort() });
    const url = new URL(container!.getConnectionUri());
    url.hostname = '127.0.0.1'; url.port = String(proxy.port);
    const throughProxy = createPool(url.toString(), { max: 1 });
    try {
      await expect(dispatchOnce(throughProxy, published.config)).rejects.toMatchObject({ stage: 'commit' });
      await proxy.commitObserved;
      await completeHandoff(published);
      expect((await position(published.config)).last_tick).not.toBe(before.last_tick);
      expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'idle', received: 0 });
      await completeHandoff(published);
    } finally {
      await throughProxy.end();
      await proxy.close();
    }
  });

  it('returns busy for the competing dispatcher and recovers after the lock holder rolls back', async () => {
    const published = await publish();
    let signalEntered!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>(resolve => { signalEntered = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const paused = intercept(pool, async (client, sql, execute) => {
      const result = await execute();
      if (sql.includes('FROM pgque.receive')) {
        signalEntered();
        await released;
        await client.query('SELECT 1 / 0');
      }
      return result;
    });
    const first = dispatchOnce(paused, published.config);
    const rejected = expect(first).rejects.toMatchObject({ sqlstate: '22012' });
    try {
      await entered;
      expect(await dispatchOnce(observer, published.config)).toMatchObject({ status: 'busy', received: 0 });
      await noHandoff(published);
    } finally { resume(); }
    await rejected;
    expect(await dispatchOnce(observer, published.config)).toMatchObject({ status: 'committed', accepted: 3 });
    await completeHandoff(published);
  });

  it('stops after three failures of one tick window despite changing batch IDs and SQLSTATEs', async () => {
    const published = await publish();
    const ids: string[] = [];
    const log = capture();
    const faulty = intercept(pool, async (client, sql, execute) => {
      const result = await execute();
      if (sql.includes('FROM pgque.receive')) {
        ids.push(String(result.rows[0]?.batch_id));
        await client.query(ids.length === 2 ? "DO $$ BEGIN RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='injected'; END $$" : 'SELECT 1 / 0');
      }
      return result;
    });
    await expect(runDispatcher(faulty, published.config, AbortSignal.timeout(5_000), log.logger)).rejects.toBeInstanceOf(DispatchFailure);
    expect(new Set(ids).size).toBe(3);
    expect(log.failures.map(row => row.windowFailures)).toEqual([1, 2, 3]);
    expect(new Set(log.failures.map(row => row.window)).size).toBe(1);
    expect(log.failures.every(row => row.window !== null)).toBe(true);
    expect(log.errorTimes[1]! - log.errorTimes[0]!).toBeGreaterThanOrEqual(8);
    expect(log.errorTimes[2]! - log.errorTimes[1]!).toBeGreaterThanOrEqual(8);
    await noHandoff(published);
    expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'committed', accepted: 3 });
  });

  it.each(['backend termination', 'transaction timeout', 'temporary file limit'])(
    'halts repeated same-window %s after three actual database failures', async (fault) => {
      const published = await publish();
      const log = capture();
      let attempts = 0;
      const faulty = intercept(pool, async (client, sql, execute) => {
        const result = fault === 'transaction timeout' && sql.startsWith('SET LOCAL transaction_timeout')
          ? await client.query("SET LOCAL transaction_timeout = '500ms'") : await execute();
        if (sql.startsWith('INSERT INTO pghelm.ingress_event')) {
          attempts++;
          if (fault === 'backend termination') await terminate(client);
          else if (fault === 'transaction timeout') {
            await once(client, 'error');
          } else {
            await client.query("SET LOCAL work_mem = '64kB'");
            await client.query("SET LOCAL temp_file_limit = '0kB'");
            await client.query("SELECT md5(i::text) FROM generate_series(1,50000) AS i ORDER BY 1");
          }
        }
        return result;
      });
      const code = fault === 'backend termination' ? '57P01' : fault === 'transaction timeout' ? '25P04' : '53400';
      await expect(runDispatcher(faulty, published.config, AbortSignal.timeout(10_000), log.logger)).rejects.toMatchObject({ sqlstate: code });
      expect(attempts).toBe(3);
      expect(log.failures.map(row => row.windowFailures)).toEqual([1, 2, 3]);
      expect(log.failures.every(row => row.sqlstate === code && row.window !== null)).toBe(true);
      await noHandoff(published);
      expect(await dispatchOnce(pool, published.config)).toMatchObject({ status: 'committed', accepted: 3 });
      await completeHandoff(published);
    },
  );

  it('backs off repeated before-window backend failures, then resumes without spending the poison budget', async () => {
    const published = await publish();
    const controller = new AbortController();
    const log = capture(controller);
    let failures = 0;
    const faulty = intercept(pool, async (client, sql, execute) => {
      const result = await execute();
      if (sql === 'BEGIN' && failures++ < 3) await terminate(client);
      return result;
    });
    await runDispatcher(faulty, published.config, AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]), log.logger);
    expect(log.failures).toHaveLength(3);
    expect(log.failures.every(row => row.window === null && row.windowFailures === 0 && row.sqlstate === '57P01')).toBe(true);
    expect(log.errorTimes[1]! - log.errorTimes[0]!).toBeGreaterThanOrEqual(900);
    expect(log.errorTimes[2]! - log.errorTimes[1]!).toBeGreaterThanOrEqual(1_900);
    expect(controller.signal.aborted).toBe(true);
    await completeHandoff(published);
  });

  it.each(['before window', 'after window'])('treats binding-query backend loss %s as an availability fault', async (boundary) => {
    const published = await publish();
    const controller = new AbortController();
    const log = capture(controller);
    let bindingQueries = 0;
    let kills = 0;
    const faulty = intercept(pool, async (client, sql, execute) => {
      if (sql === 'BEGIN') bindingQueries = 0;
      if (sql.includes('FROM pghelm.source s CROSS JOIN pghelm.engine e')) {
        bindingQueries++;
        if ((boundary === 'before window' && bindingQueries === 1 && kills < 1)
          || (boundary === 'after window' && bindingQueries === 2)) {
          kills++;
          await terminate(client);
        }
      }
      return execute();
    });
    const run = runDispatcher(faulty, published.config, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), log.logger);
    if (boundary === 'before window') {
      await run;
      expect(kills).toBe(1);
      expect(log.failures).toMatchObject([{ stage: 'binding', window: null, sqlstate: '57P01', windowFailures: 0 }]);
      expect(controller.signal.aborted).toBe(true);
      await completeHandoff(published);
    } else {
      await expect(run).rejects.toMatchObject({ stage: 'binding', sqlstate: '57P01', fatal: false });
      expect(kills).toBe(3);
      expect(log.failures.map(row => row.windowFailures)).toEqual([1, 2, 3]);
      await noHandoff(published);
    }
  });

  it('preserves the same-window failure budget across a busy poll and a before-window connection failure', async () => {
    const published = await publish();
    const blocker = await observer.connect();
    const log = capture();
    let transactions = 0;
    let busyPolls = 0;
    const faulty = intercept(pool, async (client, sql, execute) => {
      const result = await execute();
      if (sql === 'BEGIN') {
        transactions++;
        if (transactions === 3) await terminate(client);
      }
      if (sql.includes('pg_try_advisory_xact_lock') && result.rows[0]?.locked === false) {
        busyPolls++;
        await blocker.query('ROLLBACK');
      }
      if (sql.includes('FROM pgque.receive')) await client.query('SELECT 1 / 0');
      if (sql === 'ROLLBACK' && transactions === 1) {
        await blocker.query('BEGIN');
        await blocker.query('SELECT pg_advisory_xact_lock(1346848837,2)');
      }
      return result;
    });
    try {
      await expect(runDispatcher(faulty, published.config, AbortSignal.timeout(10_000), log.logger)).rejects.toMatchObject({ sqlstate: '22012' });
      expect(transactions).toBe(5);
      expect(busyPolls).toBe(1);
      expect(log.failures.map(row => row.windowFailures)).toEqual([1, 1, 2, 3]);
      expect(log.failures[1]).toMatchObject({ window: null, sqlstate: '57P01' });
      expect(new Set(log.failures.filter(row => row.window !== null).map(row => row.window)).size).toBe(1);
      await noHandoff(published);
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
  });
});
