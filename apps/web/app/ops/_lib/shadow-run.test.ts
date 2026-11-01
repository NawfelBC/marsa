import { describe, expect, it } from 'vitest';
import { shadowRunBlock } from './shadow-run';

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
      { state: 'running' as const, since: new Date('2026-11-01T15:59:00Z') },
      'A shadow run is in progress (started 19:59): the report appears below when it is ready.',
    ],
    ['the last run failed: may run again', [done], { state: 'failed' as const }, null],
    ['ready', [done], null, null],
  ] as const)('%s', (_name, imports, shadow, expected) =>
    expect(shadowRunBlock({ imports, shadow }, now)).toBe(expected),
  );
});
