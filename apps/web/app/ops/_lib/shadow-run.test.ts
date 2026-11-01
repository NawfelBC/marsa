import { describe, expect, it } from 'vitest';
import { shadowRunActive, shadowRunBlock, shadowRunStalled } from './shadow-run';

describe('shadowRunBlock', () => {
  const now = new Date('2026-11-01T16:00:00Z');
  const done = {
    status: 'done' as const,
    messagesStored: 10,
    pending: 0,
    finishedAt: new Date('2026-11-01T15:00:00Z'),
    lastReadAt: new Date('2026-11-01T15:05:00Z'),
  };
  const reading = { ...done, pending: 3, lastReadAt: new Date('2026-11-01T15:58:00Z') };
  it.each([
    ['nothing imported', [], null, 'Import past emails first.'],
    [
      'an import still reading',
      [reading],
      null,
      'Wait until the import is done: prices are still being read.',
    ],
    [
      'a run waiting in the queue',
      [done],
      { state: 'queued' as const, since: new Date('2026-11-01T15:58:00Z') },
      'A shadow run is in progress (started 19:58): the report appears below when it is ready.',
    ],
    [
      'a run under way, even while an import reads',
      [reading],
      {
        state: 'running' as const,
        since: new Date('2026-11-01T15:59:00Z'),
        lastActivityAt: new Date('2026-11-01T15:59:30Z'),
      },
      'A shadow run is in progress (started 19:59): the report appears below when it is ready.',
    ],
    ['the last run failed: may run again', [done], { state: 'failed' as const }, null],
    ['ready', [done], null, null],
  ] as const)('%s', (_name, imports, shadow, expected) =>
    expect(shadowRunBlock({ imports, shadow }, now)).toBe(expected),
  );
});

describe('a run that stopped (its worker restarted while pg-boss still says active)', () => {
  const now = new Date('2026-11-01T16:00:00Z');
  const running = (lastCall: string) => ({
    state: 'running' as const,
    since: new Date('2026-11-01T15:30:00Z'),
    lastActivityAt: new Date(lastCall),
  });
  it('is stopped after 10 minutes with no AI call, and no longer holds the lock', () => {
    expect(shadowRunStalled(running('2026-11-01T15:51:00Z'), now)).toBeNull();
    expect(shadowRunActive(running('2026-11-01T15:51:00Z'), now)).toBe(true);
    expect(shadowRunStalled(running('2026-11-01T15:50:00Z'), now)).toBe(10);
    expect(shadowRunActive(running('2026-11-01T15:43:00Z'), now)).toBe(false);
    const done = {
      status: 'done' as const,
      messagesStored: 1,
      pending: 0,
      finishedAt: new Date('2026-11-01T15:00:00Z'),
      lastReadAt: new Date('2026-11-01T15:00:00Z'),
    };
    expect(shadowRunBlock({ imports: [done], shadow: running('2026-11-01T15:43:00Z') }, now)).toBeNull();
  });
  it('a queued run is never stopped, a failed one never active', () => {
    expect(shadowRunStalled({ state: 'queued', since: new Date('2026-11-01T10:00:00Z') }, now)).toBeNull();
    expect(shadowRunActive({ state: 'failed' }, now)).toBe(false);
    expect(shadowRunActive(null, now)).toBe(false);
  });
});
