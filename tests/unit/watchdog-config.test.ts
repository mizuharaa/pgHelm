import { describe, expect, it } from 'vitest';
import { readWatchdogConfig } from '../../src/config.js';

describe('watchdog configuration', () => {
  it('runs with separate credentials and bounded defaults without admin configuration', () => {
    const databaseUrl = 'postgresql://watchdog:p@localhost/pghelm';
    expect(readWatchdogConfig({ WATCHDOG_DATABASE_URL: databaseUrl })).toEqual({
      databaseUrl, poolMax: 2, pageSize: 32, pollMs: 250,
    });
    expect(() => readWatchdogConfig({ DATABASE_URL: databaseUrl })).toThrow();
  });
  it('accepts explicit bounded settings independently of worker settings', () => {
    expect(readWatchdogConfig({ WATCHDOG_DATABASE_URL: 'postgresql://watchdog:p@127.0.0.1/pghelm',
      WATCHDOG_POOL_MAX: '1', WATCHDOG_PAGE_SIZE: '256', WATCHDOG_POLL_MS: '60000', POOL_MAX: '0',
    })).toMatchObject({ poolMax: 1, pageSize: 256, pollMs: 60_000 });
  });
  it.each([
    { WATCHDOG_POOL_MAX: '0' }, { WATCHDOG_POOL_MAX: '17' },
    { WATCHDOG_PAGE_SIZE: '0' }, { WATCHDOG_PAGE_SIZE: '257' }, { WATCHDOG_PAGE_SIZE: '1.5' },
    { WATCHDOG_POLL_MS: '9' }, { WATCHDOG_POLL_MS: '60001' }, { WATCHDOG_POLL_MS: 'NaN' },
  ])('rejects settings that break resource or polling bounds: %o', (settings) => {
    expect(() => readWatchdogConfig({ WATCHDOG_DATABASE_URL: 'postgresql://watchdog:p@localhost/pghelm',
      ...settings })).toThrow('Invalid watchdog configuration');
  });
  it('rejects a remote database rather than falling back to admin credentials', () => {
    expect(() => readWatchdogConfig({ WATCHDOG_DATABASE_URL: 'postgresql://watchdog:p@remote.example/pghelm',
      DATABASE_URL: 'postgresql://admin:p@localhost/pghelm' })).toThrow('Use an explicit local pghelm database URL');
  });
});
