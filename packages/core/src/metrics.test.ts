import { describe, expect, it } from 'vitest';
import {
  agoLabel,
  ageLabel,
  calendarWeek,
  clockTime,
  countWord,
  crewStatus,
  deltaPercent,
  formatDuration,
  greeting,
  localDay,
  fullDate,
  longDate,
  median,
  percentOf,
  periodSoFar,
  todayAcrossClocks,
  untilReal,
  quarterSoFar,
  monthName,
  previousPeriod,
  sameLocalDay,
  shortDate,
  weekStartDate,
  weekdayName,
  weekdaysLabel,
  shortMonthName,
  workdaySoFar,
} from './metrics';
import { zonedTime } from './time';

const TZ = 'Asia/Dubai';
const anchor = zonedTime('2026-10-27', '09:46', TZ); // Tuesday

describe('periods (tenant time zone, D11)', () => {
  it('today for crew output starts at workdayStart; other "today" figures at midnight', () => {
    expect(workdaySoFar(anchor, TZ, '07:00')).toEqual({
      start: zonedTime('2026-10-27', '07:00', TZ),
      end: anchor,
    });
    expect(localDay(anchor, TZ).start).toEqual(zonedTime('2026-10-27', '00:00', TZ));
  });

  it('is empty before the workday starts', () => {
    const early = zonedTime('2026-10-27', '06:30', TZ);
    const p = workdaySoFar(early, TZ, '07:00');
    expect(p.start).toEqual(early);
    expect(p.end).toEqual(early);
  });

  it('uses the local date across the UTC midnight boundary', () => {
    // 00:30 Dubai is 20:30 UTC the day before.
    const justAfterMidnight = zonedTime('2026-10-28', '00:30', TZ);
    expect(localDay(justAfterMidnight, TZ).start).toEqual(zonedTime('2026-10-28', '00:00', TZ));
  });

  it('computes week and month so far, and the whole calendar week', () => {
    expect(periodSoFar('today', anchor, TZ, '07:00').start).toEqual(zonedTime('2026-10-27', '07:00', TZ));
    expect(periodSoFar('week', anchor, TZ, '07:00').start).toEqual(zonedTime('2026-10-26', '00:00', TZ));
    expect(periodSoFar('month', anchor, TZ, '07:00').start).toEqual(zonedTime('2026-10-01', '00:00', TZ));
    expect(monthName(anchor, TZ)).toBe('October');
    expect(quarterSoFar(anchor, TZ)).toEqual({ start: zonedTime('2026-10-01', '00:00', TZ), end: anchor });
    expect(quarterSoFar(zonedTime('2026-03-31', '23:00', TZ), TZ).start).toEqual(
      zonedTime('2026-01-01', '00:00', TZ),
    );
    expect(calendarWeek(anchor, TZ)).toEqual({
      start: zonedTime('2026-10-26', '00:00', TZ),
      end: zonedTime('2026-11-02', '00:00', TZ),
    });
    expect(weekStartDate('2026-11-01')).toBe('2026-10-26');
  });

  it('compares like for like: same hours last week, same elapsed week, same day last month', () => {
    const today = periodSoFar('today', anchor, TZ, '07:00');
    expect(previousPeriod('today', today, TZ)).toEqual({
      start: zonedTime('2026-10-20', '07:00', TZ),
      end: zonedTime('2026-10-20', '09:46', TZ),
    });
    const month = periodSoFar('month', zonedTime('2026-03-31', '10:00', TZ), TZ, '07:00');
    expect(previousPeriod('month', month, TZ)).toEqual({
      start: zonedTime('2026-02-01', '00:00', TZ),
      end: zonedTime('2026-02-28', '10:00', TZ),
    });
    expect(previousPeriod('week', periodSoFar('week', anchor, TZ, '07:00'), TZ).start).toEqual(
      zonedTime('2026-10-19', '00:00', TZ),
    );
  });
});

describe('crew status (B108)', () => {
  const at = (time: string) => zonedTime('2026-10-27', time, TZ);
  it.each([
    [{ hired: 9, working: 8, continuous: 8 }, '09:42', 'All 8 crew members working', '8 working'],
    [{ hired: 9, working: 5, continuous: 8 }, '09:42', '5 crew members working', '5 working'],
    [{ hired: 2, working: 1, continuous: 2 }, '09:42', '1 crew member working', '1 working'],
    [{ hired: 1, working: 1, continuous: 1 }, '09:42', '1 crew member working', '1 working'],
    [{ hired: 9, working: 0, continuous: 8 }, '06:59', 'Crew on standby · back at 07:00', 'On standby'],
    [{ hired: 9, working: 0, continuous: 8 }, '00:00', 'Crew on standby · back at 07:00', 'On standby'],
  ])('%o at %s reads "%s"', (crew, time, text, short) => {
    expect(crewStatus(crew, at(time), TZ, '07:00')).toMatchObject({ text, short });
  });

  it('never says "0 crew members working": after the day starts, a crew with nothing to do has no chip', () => {
    expect(crewStatus({ hired: 9, working: 0, continuous: 8 }, at('07:00'), TZ, '07:00')).toBeNull();
    expect(crewStatus({ hired: 9, working: 0, continuous: 8 }, at('22:53'), TZ, '07:00')).toBeNull();
  });

  it('no crew hired: no chip', () => {
    expect(crewStatus({ hired: 0, working: 0, continuous: 0 }, at('05:00'), TZ, '07:00')).toBeNull();
  });
});

describe('wording', () => {
  it.each([
    ['04:59', 'Good evening'],
    ['05:00', 'Good morning'],
    ['11:59', 'Good morning'],
    ['12:00', 'Good afternoon'],
    ['17:00', 'Good evening'],
  ])('greets at %s with %s', (time, expected) => {
    expect(greeting(zonedTime('2026-10-27', time, TZ), TZ)).toBe(expected);
  });

  it('writes 0–10 as words and larger numbers as digits', () => {
    expect(countWord(7, { capitalize: true })).toBe('Seven');
    expect(countWord(0)).toBe('zero');
    expect(countWord(11)).toBe('11');
    expect(countWord(1234)).toBe('1,234');
  });

  it.each([
    [41, '41 s'],
    [720, '12 min'],
    [3600, '1 h'],
    [12_000, '3 h 20 min'],
    [200_000, '2 d'],
    [-5, '0 s'],
  ])('formats %d s as %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });

  it('labels ages', () => {
    expect(ageLabel(new Date(anchor.getTime() - 30_000), anchor)).toBe('just now');
    expect(ageLabel(new Date(anchor.getTime() - 4 * 60_000), anchor)).toBe('4 min');
    expect(agoLabel(new Date(anchor.getTime() - 61 * 60_000), anchor)).toBe('1 h ago');
    expect(agoLabel(new Date(anchor.getTime() - 50 * 3_600_000), anchor)).toBe('2 d ago');
    expect(agoLabel(anchor, anchor)).toBe('just now');
  });

  it('formats dates in the tenant time zone', () => {
    expect(shortDate(zonedTime('2026-10-29', '06:00', TZ), TZ)).toBe('29 Oct');
    expect(longDate(anchor, TZ)).toBe('Tuesday, 27 October');
    expect(fullDate('2026-07-28')).toBe('28 July 2026');
    expect(fullDate('2027-01-05')).toBe('5 January 2027');
    expect(clockTime(anchor, TZ)).toBe('09:46');
    expect(weekdayName(anchor, TZ)).toBe('Tuesday');
    expect(weekdaysLabel('thu')).toBe('Thursdays');
    expect(shortMonthName(anchor, TZ)).toBe('Oct');
    expect(sameLocalDay(anchor, zonedTime('2026-10-27', '23:59', TZ), TZ)).toBe(true);
    expect(sameLocalDay(anchor, zonedTime('2026-10-28', '00:00', TZ), TZ)).toBe(false);
  });
});

describe('numbers', () => {
  it('takes medians of odd, even and empty sets', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('rounds percentages and deltas, null when there is no base', () => {
    expect(percentOf(62, 72)).toBe(86);
    expect(percentOf(0, 0)).toBeNull();
    expect(deltaPercent(571, 510)).toBe(12);
    expect(deltaPercent(5, 0)).toBeNull();
    expect(deltaPercent(90, 100)).toBe(-10);
  });
});

describe('untilReal', () => {
  const start = new Date('2026-10-28T03:00:00Z');
  const demoNow = new Date('2026-10-28T14:00:00Z');
  it.each([
    [
      'a demo clock behind real time: the live rows count',
      new Date('2026-10-28T16:05:00Z'),
      '2026-10-28T16:05:00.000Z',
    ],
    ['the same clock (every client tenant): unchanged', demoNow, '2026-10-28T14:00:00.000Z'],
    [
      'a demo clock moved ahead ("Advance time"): unchanged',
      new Date('2026-10-28T09:00:00Z'),
      '2026-10-28T14:00:00.000Z',
    ],
  ])('%s', (_name, realNow, end) => {
    const period = untilReal({ start, end: demoNow }, realNow);
    expect(period.start).toEqual(start);
    expect(period.end.toISOString()).toBe(end);
  });
});

describe('todayAcrossClocks (B280)', () => {
  const start = new Date('2026-10-28T20:00:00Z'); // the demo's midnight in Dubai
  const demoNow = new Date('2026-10-29T03:00:00Z');
  it.each([
    [
      'behind real time: as untilReal',
      new Date('2026-10-29T05:00:00Z'),
      start.toISOString(),
      '2026-10-29T05:00:00.000Z',
    ],
    ['the same clock: unchanged', demoNow, start.toISOString(), demoNow.toISOString()],
    // Advanced 5 h past midnight: an email the crew handles now is stamped 22:00 the day before.
    [
      'ahead of real time: the start moves back by the gap',
      new Date('2026-10-28T22:00:00Z'),
      '2026-10-28T15:00:00.000Z',
      demoNow.toISOString(),
    ],
  ])('%s', (_name, realNow, from, to) => {
    const period = todayAcrossClocks({ start, end: demoNow }, realNow);
    expect([period.start.toISOString(), period.end.toISOString()]).toEqual([from, to]);
  });
  it('ahead, with the time the clock was moved: only rows since then are added', () => {
    const movedAt = new Date('2026-10-28T21:30:00Z');
    const p = todayAcrossClocks({ start, end: demoNow }, new Date('2026-10-28T22:00:00Z'), movedAt);
    expect(p.start.toISOString()).toBe('2026-10-28T20:00:00.000Z');
    const later = todayAcrossClocks(
      { start, end: demoNow },
      new Date('2026-10-28T22:00:00Z'),
      new Date('2026-10-28T19:00:00Z'),
    );
    expect(later.start.toISOString()).toBe('2026-10-28T19:00:00.000Z');
  });
});
