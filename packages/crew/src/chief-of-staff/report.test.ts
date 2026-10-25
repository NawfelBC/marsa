import { describe, expect, it } from 'vitest';
import { periodEnd, periodLabel } from './report';

describe('report periods (09 §1.4: ISO weeks)', () => {
  it('labels the week and the month as the Reports page does', () => {
    expect(periodLabel('week', '2026-10-19')).toBe('Week 43 · 19 to 25 October');
    expect(periodLabel('week', '2026-10-26')).toBe('Week 44 · 26 October to 1 November');
    expect(periodLabel('month', '2026-10-01')).toBe('October 2026');
  });
  it('the period after: next Monday, or the 1st of the next month', () => {
    expect(periodEnd('week', '2026-10-19')).toBe('2026-10-26');
    expect(periodEnd('month', '2026-10-01')).toBe('2026-11-01');
    expect(periodEnd('month', '2026-12-01')).toBe('2027-01-01');
  });
});
