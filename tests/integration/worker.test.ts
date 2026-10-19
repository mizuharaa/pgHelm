import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { provisionSource, publishDemo, dispatchOnce } from '../../src/dispatcher.js';
import { acquireLease, renewLease, releaseLease, startAttempt, completeAttempt, inspectAttempt, requireWorkerPrivileges } from '../../src/leases.js';

const root = resolve(import.meta.dirname, '../..');
let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>;
let worker: ReturnType<typeof createPool>;
let workerUrl: string;
const config = { queue: 'worker_fixture', consumer: 'dispatcher', generation: randomUUID(),
  shardCount: 16, maxBatchEvents: 500, pollMs: 100 };
beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri(), { max: 4 });
  await migrate(admin);
  await provisionSource(admin, config);
  const grants = await readFile(resolve(root, 'infra/worker-role.sql'), 'utf8');
  await admin.query(grants);
  await admin.query(grants);
  await admin.query("CREATE ROLE worker_login LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_worker TO worker_login");
  const url = new URL(container.getConnectionUri());
  url.username = 'worker_login'; url.password = 'synthetic_only'; workerUrl = url.toString();
  worker = createPool(workerUrl, { max: 2 });
});
afterAll(async () => { await worker?.end(); await admin?.end(); await container?.stop(); });

async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) { if (await check()) return; await delay(20); }
  throw new Error('Worker observation deadline exceeded');
}

function child(shard: number) {
  const env: NodeJS.ProcessEnv = { ...process.env, WORKER_DATABASE_URL: workerUrl, LEASE_TTL_MS: '1500', LEASE_RENEW_MS: '200' };
  delete env.DATABASE_URL;
  // Windows: IPC raises the registered Node signal event; this is not POSIX signal delivery.
  const processChild = spawn(process.execPath, ['--input-type=module', '-e',
    `process.argv[2]='lease-worker';process.argv[3]='${shard}';process.on('message',()=>{process.disconnect();process.emit('SIGTERM')});await import('./dist/cli.js');`],
  { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  processChild.stdout!.on('data', data => { output += String(data); });
  processChild.stderr!.on('data', data => { output += String(data); });
  // Error exits must not be kept alive by the test-only IPC listener.
  const exit = new Promise<number | null>((resolveExit, reject) => {
    processChild.once('error', reject);
    processChild.once('exit', code => resolveExit(code));
  });
  return { process: processChild, exit, output: () => output,
    async stop(force = false) {
      if (processChild.exitCode !== null || processChild.signalCode !== null) return exit;
      if (force) processChild.kill('SIGKILL'); else processChild.send('stop');
      return exit;
    } };
}

it('runs a restricted CLI without DATABASE_URL, renews, and drains through the Node signal handler', async () => {
  const running = child(0);
  try {
    await until(async () => running.output().includes('Lease renewed'));
    const [state] = (await admin.query('SELECT owner,epoch::text,renewed_at FROM pghelm.shard WHERE shard_id=0')).rows;
    expect(state.owner).not.toBeNull();
    expect(state.epoch).toBe('1');
    expect(await running.stop()).toBe(0);
    expect(running.output()).toContain('Lease released');
    expect((await admin.query('SELECT owner,epoch::text FROM pghelm.shard WHERE shard_id=0')).rows)
      .toEqual([{ owner: null, epoch: '2' }]);
  } finally { await running.stop(true); }
});

it('keeps a second process waiting, then takes over after the first process is killed and its lease expires', async () => {
  const first = child(1);
  let second: ReturnType<typeof child> | undefined;
  try {
    await until(async () => first.output().includes('"status":"acquired"'));
    const original = (await admin.query('SELECT owner,epoch::text FROM pghelm.shard WHERE shard_id=1')).rows[0];
    second = child(1);
    await until(async () => second!.output().includes('"status":"unavailable"'));
    expect((await admin.query('SELECT owner,epoch::text FROM pghelm.shard WHERE shard_id=1')).rows[0]).toEqual(original);
    await first.stop(true);
    await until(async () => second!.output().includes('"status":"taken_over"'));
    const replacement = (await admin.query('SELECT owner,epoch::text FROM pghelm.shard WHERE shard_id=1')).rows[0];
    expect(replacement.owner).not.toBe(original.owner);
    expect(BigInt(replacement.epoch)).toBe(BigInt(original.epoch) + 1n);
    expect(await second.stop()).toBe(0);
  } finally { await first.stop(true); await second?.stop(true); }
});

async function finiteCli(env: NodeJS.ProcessEnv) {
  return promisify(execFile)(process.execPath, [resolve(root, 'dist/cli.js'), 'lease-worker', '2'],
    { cwd: root, env, windowsHide: true, timeout: 10_000 });
}
it('rejects missing worker credentials and admin credentials before acquiring a shard', async () => {
  const env = { ...process.env };
  delete env.WORKER_DATABASE_URL; delete env.DATABASE_URL;
  await expect(finiteCli(env)).rejects.toMatchObject({ code: 1 });
  await expect(finiteCli({ ...env, WORKER_DATABASE_URL: container!.getConnectionUri() }))
    .rejects.toMatchObject({ code: 1, stdout: expect.stringContaining('WORKER_PRIVILEGES_TOO_BROAD') });
  expect((await admin.query('SELECT epoch::text FROM pghelm.shard WHERE shard_id=2')).rows).toEqual([{ epoch: '0' }]);
});

it('refuses a worker login that acquires inbox INSERT privileges', async () => {
  await admin.query('GRANT INSERT ON pghelm.job TO worker_login');
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, WORKER_DATABASE_URL: workerUrl }; delete env.DATABASE_URL;
    await expect(finiteCli(env)).rejects.toMatchObject({ code: 1, stdout: expect.stringContaining('WORKER_PRIVILEGES_TOO_BROAD') });
  } finally { await admin.query('REVOKE INSERT ON pghelm.job FROM worker_login'); }
});

it('rejects column-level ownership writes in both preflight and the actual CLI', async () => {
  await admin.query('GRANT UPDATE (owner) ON pghelm.shard TO worker_login');
  try {
    expect((await worker.query(`SELECT has_table_privilege(current_user,'pghelm.shard','UPDATE') AS table_write,
      has_any_column_privilege(current_user,'pghelm.shard','UPDATE') AS column_write`)).rows)
      .toEqual([{ table_write: false, column_write: true }]);
    await expect(requireWorkerPrivileges(worker)).rejects.toThrow('WORKER_PRIVILEGES_TOO_BROAD');
    const env: NodeJS.ProcessEnv = { ...process.env, WORKER_DATABASE_URL: workerUrl }; delete env.DATABASE_URL;
    await expect(finiteCli(env)).rejects.toMatchObject({ code: 1,
      stdout: expect.stringContaining('WORKER_PRIVILEGES_TOO_BROAD') });
    expect((await admin.query('SELECT epoch::text FROM pghelm.shard WHERE shard_id=2')).rows).toEqual([{ epoch: '0' }]);
  } finally { await admin.query('REVOKE UPDATE (owner) ON pghelm.shard FROM worker_login'); }
});

it('runs the timer guard with PUBLIC language usage revoked', async () => {
  await admin.query('REVOKE USAGE ON LANGUAGE plpgsql FROM PUBLIC');
  try {
    const lease = await acquireLease(worker, 3, randomUUID(), 5000);
    expect(lease.status).toBe('acquired');
    if (lease.status === 'unavailable') throw new Error('Fixture shard unexpectedly held');
    await releaseLease(worker, lease);
  } finally { await admin.query('GRANT USAGE ON LANGUAGE plpgsql TO PUBLIC'); }
});

it('exercises committed TypeScript start/completion seams without running a handler', async () => {
  const [published] = await publishDemo(admin, config, 1);
  await admin.query('SELECT pgque.force_tick($1)', [config.queue]);
  await admin.query('SELECT pgque.ticker($1)', [config.queue]);
  expect(await dispatchOnce(admin, config)).toMatchObject({ accepted: 1 });
  const job = (await admin.query('SELECT shard_id FROM pghelm.job WHERE job_id=$1', [published!.jobId])).rows[0];
  const acquired = await acquireLease(worker, job.shard_id, randomUUID(), 5000);
  expect(acquired.status).not.toBe('unavailable');
  if (acquired.status === 'unavailable') throw new Error('Fixture shard unexpectedly held');
  const renewed = await renewLease(worker, acquired, 5000);
  expect(renewed.epoch).toBe(acquired.epoch);
  const attemptId = randomUUID();
  expect(await startAttempt(worker, renewed, attemptId)).toMatchObject({ status: 'started', jobId: published!.jobId });
  expect(await startAttempt(worker, renewed, attemptId)).toMatchObject({ status: 'already_started' });
  expect(await inspectAttempt(worker, attemptId)).toMatchObject({ attempt_id: attemptId, outcome: null });
  expect(await completeAttempt(worker, renewed, attemptId)).toMatchObject({ status: 'completed' });
  expect(await completeAttempt(worker, renewed, attemptId)).toMatchObject({ status: 'already_completed' });
  expect(await inspectAttempt(worker, attemptId)).toMatchObject({ outcome: 'success', terminal_job_id: published!.jobId });
  await releaseLease(worker, renewed);
  expect(worker.waitingCount).toBe(0);
  expect(worker.totalCount).toBeLessThanOrEqual(2);
});
