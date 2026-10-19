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
import { provisionSource } from '../../src/dispatcher.js';

const root = resolve(import.meta.dirname, '../..');
let container: StartedPostgreSqlContainer | undefined;
let admin: ReturnType<typeof createPool>;
let workerUrl: string;
let env: NodeJS.ProcessEnv;
const config = { queue: 'execution_cli', consumer: 'execution_dispatcher', generation: randomUUID(),
  shardCount: 1, maxBatchEvents: 500, pollMs: 100 };

beforeAll(async () => {
  await promisify(execFile)(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
    { cwd: root, windowsHide: true });
  container = await new PostgreSqlContainer('postgres:17-bookworm@sha256:3645570cccdfa447589da9f57dd740faa29b30938e861289a5574b6ca6b03826')
    .withDatabase('pghelm').start();
  admin = createPool(container.getConnectionUri());
  await migrate(admin);
  await provisionSource(admin, config);
  await admin.query(await readFile(resolve(root, 'infra/worker-role.sql'), 'utf8'));
  await admin.query("CREATE ROLE execution_cli_login LOGIN PASSWORD 'synthetic_only'; GRANT pghelm_worker TO execution_cli_login");
  const url = new URL(container.getConnectionUri());
  url.username = 'execution_cli_login'; url.password = 'synthetic_only'; workerUrl = url.toString();
  env = { ...process.env, DATABASE_URL: container.getConnectionUri(), SOURCE_GENERATION: config.generation,
    DISPATCH_QUEUE: config.queue, DISPATCH_CONSUMER: config.consumer, SHARD_COUNT: '1', MAX_BATCH_EVENTS: '500' };
});
afterAll(async () => { await admin?.end(); await container?.stop(); });

async function cli(...args: string[]) {
  return promisify(execFile)(process.execPath, ['dist/cli.js', ...args], { cwd: root, env, windowsHide: true });
}

it('runs publish -> tick -> dispatch -> restricted worker -> terminal through the real CLI', async () => {
  const published = JSON.parse((await cli('publish-demo', '5')).stdout.trim()) as { published: { jobId: string }[] };
  await cli('dispatch-tick');
  expect(JSON.parse((await cli('dispatch-once')).stdout.trim())).toMatchObject({ status: 'committed', accepted: 5 });
  const workerEnv: NodeJS.ProcessEnv = { ...env, WORKER_DATABASE_URL: workerUrl, LEASE_TTL_MS: '1500', LEASE_RENEW_MS: '200' };
  delete workerEnv.DATABASE_URL;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    "process.argv[2]='worker';process.argv[3]='0';process.on('message',()=>{process.disconnect();process.emit('SIGTERM')});await import('./dist/cli.js');"],
  { cwd: root, env: workerEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  child.stdout!.on('data', data => { output += String(data); });
  child.stderr!.on('data', data => { output += String(data); });
  const exit = new Promise<number | null>((resolveExit, reject) => {
    child.once('error', reject); child.once('exit', resolveExit);
  });
  try {
    const deadline = Date.now() + 10_000;
    while (true) {
      const count = (await admin.query('SELECT count(*)::int AS n FROM pghelm.terminal')).rows[0]!.n;
      if (count === 5) break;
      if (child.exitCode !== null || output.includes('Command failed') || Date.now() > deadline)
        throw new Error(`Execution CLI failed before reconciliation: ${output}`);
      await delay(20);
    }
    child.send('stop');
    expect(await exit).toBe(0);
    expect(output).toContain('Attempt resolved');
    const terminals = (await admin.query('SELECT job_id,kind FROM pghelm.terminal ORDER BY job_id')).rows;
    expect(terminals).toEqual(published.published.map(job => ({ job_id: job.jobId, kind: 'success' }))
      .sort((a, b) => a.job_id.localeCompare(b.job_id)));
    expect((await admin.query('SELECT count(*)::int AS n FROM pghelm.attempt')).rows).toEqual([{ n: 5 }]);
    expect((await admin.query('SELECT owner,current_job_id,active_attempt_id FROM pghelm.shard')).rows)
      .toEqual([{ owner: null, current_job_id: null, active_attempt_id: null }]);
    expect(JSON.parse((await cli('dispatch-once')).stdout.trim())).toMatchObject({ status: 'idle', received: 0 });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exit;
  }
});
