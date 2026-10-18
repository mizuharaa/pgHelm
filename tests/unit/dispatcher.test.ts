import { expect, it } from 'vitest';
import { DispatchFailure } from '../../src/dispatcher.js';
import { readConfig, readDispatchConfig } from '../../src/config.js';

it('distinguishes a binding mismatch from a connection failure while checking the binding', () => {
  const disconnected = Object.assign(new Error('connection lost'), { code: '08006' });
  expect(new DispatchFailure('binding', null, disconnected)).toMatchObject({ fatal: false, availability: true });
  expect(new DispatchFailure('binding', 'window', disconnected)).toMatchObject({ fatal: false, availability: true });
  expect(new DispatchFailure('binding', null, new Error('SOURCE_BINDING_MISMATCH'))).toMatchObject({ fatal: true });
});

it('requires generation only for dispatch and separates smoke from dispatcher configuration', () => {
  const env = { DATABASE_URL: 'postgresql://u:p@localhost/pghelm' };
  expect(readConfig(env).queue).toBe('pghelm_demo');
  expect(() => readDispatchConfig(env)).toThrow();
  expect(() => readConfig({ ...env, QUEUE_NAME: 'pghelm_jobs' })).toThrow(/differ/);
  expect(() => readConfig({ ...env, CONSUMER_NAME: 'pghelm_dispatch' })).toThrow(/differ/);
  expect(() => readDispatchConfig({ ...env, SOURCE_GENERATION: '11111111-1111-4111-8111-111111111111', MAX_BATCH_EVENTS: '1001' })).toThrow();
});
