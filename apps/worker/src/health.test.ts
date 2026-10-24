import { describe, expect, it } from 'vitest';
import { isHealthy, type HealthState } from './health';

const base: HealthState = {
  instanceId: 'i',
  version: 'v',
  queueStarted: true,
  lastBeatAt: new Date('2026-10-27T05:46:00Z'),
};

describe('isHealthy', () => {
  it.each([
    ['fresh heartbeat', base, '2026-10-27T05:46:30Z', true],
    ['stale heartbeat (database down)', base, '2026-10-27T05:48:00Z', false],
    ['never beat', { ...base, lastBeatAt: null }, '2026-10-27T05:46:00Z', false],
    ['queue not started', { ...base, queueStarted: false }, '2026-10-27T05:46:01Z', false],
  ])('%s', (_name, state, now, expected) => {
    expect(isHealthy(state, new Date(now), 65_000)).toBe(expected);
  });
});
