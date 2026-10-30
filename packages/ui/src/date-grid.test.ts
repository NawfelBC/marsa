import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  formatDateLong,
  formatDateText,
  inRange,
  localToday,
  monthGrid,
  parseDateText,
} from './date-grid';

describe('parseDateText', () => {
  it.each([
    ['2026-10-31', '2026-10-31'],
    ['2026-1-5', '2026-01-05'],
    ['31/10/2026', '2026-10-31'],
    ['5.1.2026', '2026-01-05'],
    ['31-10-2026', '2026-10-31'],
    ['31 Oct 2026', '2026-10-31'],
    ['31 october 2026', '2026-10-31'],
    ['  1 Sept 2026 ', '2026-09-01'],
    ['29/02/2028', '2028-02-29'],
    ['29/02/2026', null],
    ['31/04/2026', null],
    ['2026-13-01', null],
    ['10/31/2026', null],
    ['31 Foo 2026', null],
    ['', null],
    ['tomorrow', null],
  ])('%j → %j', (text, iso) => {
    expect(parseDateText(text)).toBe(iso);
  });
});

describe('formatting', () => {
  it('shows a short and a long form', () => {
    expect(formatDateText('2026-10-31')).toBe('31 Oct 2026');
    expect(formatDateText('2026-01-05')).toBe('5 Jan 2026');
    expect(formatDateLong('2026-10-31')).toBe('Saturday 31 October 2026');
  });
  it('round-trips through the parser', () => {
    expect(parseDateText(formatDateText('2026-02-28'))).toBe('2026-02-28');
  });
});

describe('arithmetic', () => {
  it.each([
    ['2026-10-31', 1, '2026-11-01'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2026-12-31', 7, '2027-01-07'],
  ])('addDays(%s, %i) = %s', (iso, n, out) => {
    expect(addDays(iso, n)).toBe(out);
  });
  it.each([
    ['2026-01-31', 1, '2026-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2026-12-15', 1, '2027-01-15'],
    ['2026-01-15', -1, '2025-12-15'],
    ['2026-10-31', -12, '2025-10-31'],
  ])('addMonths(%s, %i) = %s', (iso, n, out) => {
    expect(addMonths(iso, n)).toBe(out);
  });
});

describe('monthGrid', () => {
  it('lays out six Monday-first weeks around the month', () => {
    const grid = monthGrid({ year: 2026, month: 9 });
    expect(grid).toHaveLength(6);
    expect(grid.every((w) => w.length === 7)).toBe(true);
    // 1 Oct 2026 is a Thursday: the grid starts on Monday 28 Sep.
    expect(grid[0]![0]).toBe('2026-09-28');
    expect(grid[0]![3]).toBe('2026-10-01');
    expect(grid[5]![6]).toBe('2026-11-08');
  });
  it('starts on the 1st when the month starts on a Monday', () => {
    expect(monthGrid({ year: 2026, month: 5 })[0]![0]).toBe('2026-06-01');
  });
});

describe('inRange and localToday', () => {
  it('bounds by min and max, either optional', () => {
    expect(inRange('2026-10-31')).toBe(true);
    expect(inRange('2026-10-31', '2026-11-01')).toBe(false);
    expect(inRange('2026-10-31', undefined, '2026-10-31')).toBe(true);
    expect(inRange('2026-11-01', '2026-10-01', '2026-10-31')).toBe(false);
  });
  it('reads the local calendar day', () => {
    expect(localToday(new Date(2026, 9, 31, 23, 59))).toBe('2026-10-31');
  });
});
