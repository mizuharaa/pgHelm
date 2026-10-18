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
  const dispatchEnv = { ...env, SOURCE_GENERATION: '11111111-1111-4111-8111-111111111111' };
  expect(readDispatchConfig(dispatchEnv).maxBatchEvents).toBe(500);
  expect(readDispatchConfig({ ...dispatchEnv, MAX_BATCH_EVENTS: '1000' }).maxBatchEvents).toBe(1000);
});

it('labels fatal source conflicts and internal assertions without retaining raw error messages', () => {
  for (const [message, reason] of [['SOURCE_CONTENT_CONFLICT', 'SOURCE_CONTENT_CONFLICT'],
    ['SOURCE_BINDING_MISMATCH', 'SOURCE_BINDING_MISMATCH'], ['Invalid received batch identity', 'BATCH_IDENTITY'],
    ['Incomplete durable source coverage', 'COVERAGE'], ['Batch acknowledgment failed', 'ACK_FAILED']]) {
    expect(new DispatchFailure('stage', 'window', new Error(message))).toMatchObject({ reason });
  }
  expect(new DispatchFailure('receive', 'window', Object.assign(new Error('secret'), { code: '54000' })))
    .toMatchObject({ reason: 'RECEIVE_OVERFLOW', fatal: true });
  const unknown = new DispatchFailure('stage', 'window', new Error('secret'));
  expect(unknown).toMatchObject({ reason: 'unclassified', fatal: false });
  expect(JSON.stringify(unknown)).not.toContain('secret');
});
