import { describe, expect, it } from 'vitest';
import { scheduleProgress, type Schedule } from './progress';

const d = (iso: string) => new Date(`${iso}Z`);
const ETD = d('2026-10-21T00:00:00');
const ETA = d('2026-10-31T00:00:00');

describe('scheduleProgress: estimated share of the voyage done (design/FEATURES-WOW.md §5)', () => {
  it.each<[string, Schedule, number | null]>([
    ['halfway between ETD and ETA', { now: d('2026-10-26T00:00:00'), etd: ETD, eta: ETA }, 0.5],
    ['a quarter of the way', { now: d('2026-10-23T12:00:00'), etd: ETD, eta: ETA }, 0.25],
    // The real departure beats the plan: left two days late, so less of the voyage is done.
    [
      'the ATD replaces the ETD',
      { now: d('2026-10-27T00:00:00'), atd: d('2026-10-23T00:00:00'), etd: ETD, eta: ETA },
      0.5,
    ],
    ['before departure: at the origin', { now: d('2026-10-19T00:00:00'), etd: ETD, eta: ETA }, 0],
    ['exactly at departure', { now: ETD, etd: ETD, eta: ETA }, 0],
    ['exactly at the ETA', { now: ETA, etd: ETD, eta: ETA }, 1],
    ['past the ETA: at the destination', { now: d('2026-11-05T00:00:00'), etd: ETD, eta: ETA }, 1],
    [
      'an unreadable ATD falls back to the ETD',
      { now: d('2026-10-26T00:00:00'), atd: new Date(''), etd: ETD, eta: ETA },
      0.5,
    ],
    ['only an ATD', { now: d('2026-10-26T00:00:00'), atd: ETD, eta: ETA }, 0.5],
    ['no departure date', { now: d('2026-10-26T00:00:00'), eta: ETA }, null],
    ['null dates', { now: d('2026-10-26T00:00:00'), atd: null, etd: null, eta: ETA }, null],
    ['no ETA', { now: d('2026-10-26T00:00:00'), etd: ETD }, null],
    ['ETA equal to the departure', { now: d('2026-10-26T00:00:00'), etd: ETA, eta: ETA }, null],
    ['ETA before the departure', { now: d('2026-10-26T00:00:00'), etd: ETA, eta: ETD }, null],
    ['an invalid date', { now: d('2026-10-26T00:00:00'), etd: new Date('not a date'), eta: ETA }, null],
    ['an invalid now', { now: new Date(Number.NaN), etd: ETD, eta: ETA }, null],
  ])('%s', (_label, schedule, expected) => {
    const p = scheduleProgress(schedule);
    if (expected === null) expect(p).toBeNull();
    else expect(p).toBeCloseTo(expected, 9);
  });
});
