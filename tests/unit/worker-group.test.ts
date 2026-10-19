import { expect, it } from 'vitest';
import { readWorkerGroup } from '../../src/config.js';

const env = { WORKER_DATABASE_URL: 'postgres://worker:synthetic@localhost:5432/pghelm' };
it('preserves single-shard defaults and bounds explicit shard concurrency', () => {
  expect(readWorkerGroup('0', env)).toMatchObject({ concurrency: 1, workers: [{ shardId: 0 }] });
  expect(readWorkerGroup('0,2', { ...env, WORKER_CONCURRENCY: '2' }).workers.map(x => x.shardId)).toEqual([0, 2]);
});
it.each(['', '0,', '0,0', '0,1', '1.5', '-1', '4096', 'NaN'])('rejects invalid or excessive shard selection %s', shards => {
  expect(() => readWorkerGroup(shards, env)).toThrow();
});
it.each(['0', '65', 'Infinity', '1.1'])('rejects invalid concurrency %s', value => {
  expect(() => readWorkerGroup('0', { ...env, WORKER_CONCURRENCY: value })).toThrow();
});
