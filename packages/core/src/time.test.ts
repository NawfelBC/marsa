import { describe, expect, it } from 'vitest';
import { addDays, isoWeek, localDateString, localParts, startOfLocalDay, weekdayOf, zonedTime } from './time';

describe('zonedTime', () => {
  it.each([
    ['2026-10-27', '09:46', 'Asia/Dubai', '2026-10-27T05:46:00.000Z'],
    ['2026-10-27', '00:00', 'Asia/Dubai', '2026-10-26T20:00:00.000Z'],
    ['2026-10-27', '09:46', 'Asia/Riyadh', '2026-10-27T06:46:00.000Z'],
    ['2026-07-01', '12:00', 'Europe/Berlin', '2026-07-01T10:00:00.000Z'],
    ['2026-12-01', '12:00', 'Europe/Berlin', '2026-12-01T11:00:00.000Z'],
    ['2026-03-29', '03:30', 'Europe/Berlin', '2026-03-29T01:30:00.000Z'], // just after the spring-forward gap
  ])('%s %s in %s', (date, time, tz, expected) => {
    expect(zonedTime(date, time, tz).toISOString()).toBe(expected);
  });

  it('rejects malformed input', () => {
    expect(() => zonedTime('27/10/2026', '09:46', 'Asia/Dubai')).toThrow();
    expect(() => zonedTime('2026-10-27', '9:46', 'Asia/Dubai')).toThrow();
  });
});

describe('local calendar helpers', () => {
  const instant = new Date('2026-10-26T21:30:00Z'); // 01:30 on 27 Oct in Dubai, still 26 Oct in UTC
  it('reads the local date and parts in the tenant time zone', () => {
    expect(localDateString(instant, 'Asia/Dubai')).toBe('2026-10-27');
    expect(localDateString(instant, 'UTC')).toBe('2026-10-26');
    expect(localParts(instant, 'Asia/Dubai')).toMatchObject({
      year: 2026,
      month: 10,
      day: 27,
      hour: 1,
      minute: 30,
    });
  });

  it('finds the start of the local day', () => {
    expect(startOfLocalDay(instant, 'Asia/Dubai').toISOString()).toBe('2026-10-26T20:00:00.000Z');
  });

  it('adds calendar days to ISO dates across month ends', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('knows weekdays and ISO weeks (week 43 = 19–25 Oct 2026)', () => {
    expect(weekdayOf('2026-10-27')).toBe('tue');
    expect(weekdayOf('2026-10-25')).toBe('sun');
    expect(isoWeek('2026-10-19')).toEqual({ year: 2026, week: 43 });
    expect(isoWeek('2026-10-25')).toEqual({ year: 2026, week: 43 });
    expect(isoWeek('2026-10-26')).toEqual({ year: 2026, week: 44 });
    expect(isoWeek('2027-01-01')).toEqual({ year: 2026, week: 53 });
  });
});

describe('invalid dates', () => {
  it.each(['2026/10/27', '27-10-2026', ''])('rejects %s', (bad) => {
    expect(() => addDays(bad, 1)).toThrow();
    expect(() => weekdayOf(bad)).toThrow();
    expect(() => isoWeek(bad)).toThrow();
  });
});
