import { describe, expect, it } from 'vitest';
import {
  anchorDate,
  anchorFromInstant,
  anchorNow,
  at,
  atClock,
  CANONICAL_ANCHOR,
  parseAnchor,
} from './anchor';

describe('anchor', () => {
  it('canonical anchor is Tuesday 27 Oct 2026 09:46 Dubai', () => {
    expect(anchorNow(CANONICAL_ANCHOR).toISOString()).toBe('2026-10-27T05:46:00.000Z');
  });

  it.each([
    [{ minutes: -4 }, '2026-10-27T05:42:00.000Z'],
    [{ days: -1, at: '07:30' }, '2026-10-26T03:30:00.000Z'],
    [{ days: 2, at: '00:00' }, '2026-10-28T20:00:00.000Z'],
    [{ hours: -1, minutes: -5 }, '2026-10-27T04:41:00.000Z'],
    [{ seconds: -25 }, '2026-10-27T05:45:35.000Z'],
  ])('resolves %j', (offset, expected) => {
    expect(at(CANONICAL_ANCHOR, offset).toISOString()).toBe(expected);
  });

  it('shifts every offset by the same amount when the anchor moves', () => {
    const shifted = { ...CANONICAL_ANCHOR, date: '2026-11-26' };
    const delta = (o: Parameters<typeof at>[1]) =>
      at(shifted, o).getTime() - at(CANONICAL_ANCHOR, o).getTime();
    expect(delta({ minutes: -4 })).toBe(delta({ days: -1, at: '07:30' }));
    expect(anchorDate(shifted, 4)).toBe('2026-11-30');
  });

  it('builds an anchor from now, optionally moving a weekend to a working day', () => {
    const saturday = new Date('2026-10-31T06:15:30Z'); // Saturday 10:15 Dubai
    expect(anchorFromInstant(saturday, 'Asia/Dubai')).toEqual({
      date: '2026-10-31',
      time: '10:15',
      timeZone: 'Asia/Dubai',
    });
    expect(anchorFromInstant(saturday, 'Asia/Dubai', { workingDay: true }).date).toBe('2026-10-29');
  });

  it('parses CLI values', () => {
    expect(parseAnchor('2026-10-27', 'Asia/Dubai')).toEqual(CANONICAL_ANCHOR);
    expect(parseAnchor('2026-11-03T14:05', 'Asia/Dubai')).toEqual({
      date: '2026-11-03',
      time: '14:05',
      timeZone: 'Asia/Dubai',
    });
    expect(() => parseAnchor('tomorrow', 'Asia/Dubai')).toThrow(/Invalid anchor/);
  });
});

describe('a reset at another time of day (D21)', () => {
  const late = { ...CANONICAL_ANCHOR, time: '15:30' };
  it('keeps each timestamp on the local day it has at 09:46, stopping at midnight', () => {
    // 21:00 tomorrow at 09:46 would be 02:44 the day after at 15:30: it stays tomorrow, at 23:59.
    const evening = { minutes: 1440 + (21 * 60 - (9 * 60 + 46)) };
    expect(at(CANONICAL_ANCHOR, evening).toISOString()).toBe('2026-10-28T17:00:00.000Z');
    expect(at(late, evening).toISOString()).toBe('2026-10-28T19:59:00.000Z');
    // Within the day it moves with "now": four minutes ago is still four minutes ago.
    expect(at(late, { minutes: -4 }).toISOString()).toBe('2026-10-27T11:26:00.000Z');
  });
});

describe('atClock: today by the clock', () => {
  const afternoon = { ...CANONICAL_ANCHOR, time: '14:24' };
  it.each([
    ['03:00, 6 h 46 min before 09:46', { minutes: -406 }, '2026-10-26T23:00:00.000Z'],
    ['09:40', { minutes: -6 }, '2026-10-27T05:40:00.000Z'],
    ['07:30 by name', { days: 0, at: '07:30' }, '2026-10-27T03:30:00.000Z'],
  ])('%s keeps its clock time whatever the reset time', (_, offset, expected) => {
    expect(atClock(afternoon, offset).toISOString()).toBe(expected);
    expect(atClock({ ...CANONICAL_ANCHOR, time: '04:19' }, offset).toISOString()).toBe(expected);
  });
  it('is at() at 09:46', () => {
    expect(atClock(CANONICAL_ANCHOR, { minutes: -406 })).toEqual(at(CANONICAL_ANCHOR, { minutes: -406 }));
  });
});
