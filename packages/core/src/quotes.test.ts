import { describe, expect, it } from 'vitest';
import {
  afterGreeting,
  handoverCategory,
  otherRoutesLine,
  repeatLine,
  usuallyPicks,
  type WonQuote,
} from './quotes';

const q = (selected: number): WonQuote => ({
  options: [
    { totalMinor: 669_200, transitDays: 1, routing: 'direct' },
    { totalMinor: 581_600, transitDays: 2, routing: 'via Doha' },
  ],
  selectedOptionIndex: selected,
});

describe('usuallyPicks (02 §2.5.2)', () => {
  it('needs 3 won quotes with a real choice', () => {
    expect(usuallyPicks([q(1), q(1)])).toBe('no_history');
    expect(usuallyPicks([q(1), q(1), { options: [{ totalMinor: 1 }], selectedOptionIndex: 0 }])).toBe(
      'no_history',
    );
  });

  it.each([
    [[1, 1, 1, 0], 'cheapest'],
    [[0, 0, 0, 1], 'fastest'],
    [[0, 1, 0, 1], 'no_pattern'],
  ] as const)('%j → %s', (picks, expected) => expect(usuallyPicks(picks.map(q))).toBe(expected));

  it('direct routing when that is what decides', () => {
    const won: WonQuote[] = Array.from({ length: 3 }, () => ({
      options: [
        { totalMinor: 500, transitDays: 3, routing: 'direct' },
        { totalMinor: 400, transitDays: 2, routing: 'via hub' },
      ],
      selectedOptionIndex: 0,
    }));
    expect(usuallyPicks(won)).toBe('direct');
  });
});

describe('handover reasons', () => {
  it.each([
    ['Hazardous cargo', 'hazardous'],
    ['Oversize piece (320 × 240 × 210 cm)', 'oversize'],
    ['No rate for this lane: priced by a person', 'no_rate'],
    ['Several container sizes in one request', 'other'],
  ] as const)('%s', (reason, category) => expect(handoverCategory(reason)).toBe(category));
});

describe('a repeat request for the same lane (02 §3.6 edge case 9)', () => {
  it('names the earlier quote: still valid at the same price, else superseded', () => {
    const base = { number: 'Q-1180', sentOn: '23 Oct', validUntil: '31 Oct' };
    expect(repeatLine({ ...base, samePrice: true, language: 'en' })).toBe(
      'This is the same as our quote Q-1180 of 23 Oct, still valid until 31 Oct.',
    );
    expect(repeatLine({ ...base, samePrice: false, language: 'en' })).toContain('Rates have changed since');
    expect(repeatLine({ ...base, samePrice: true, language: 'ar' })).toContain('Q-1180');
  });

  it('goes after the greeting', () => {
    expect(afterGreeting('Dear Hassan,\n\nOur offer:\n\nRegards', 'Same as Q-1180.')).toBe(
      'Dear Hassan,\n\nSame as Q-1180.\n\nOur offer:\n\nRegards',
    );
    expect(afterGreeting('Our offer: AED 5,816', 'Same as Q-1180.')).toBe(
      'Same as Q-1180.\n\nOur offer: AED 5,816',
    );
  });
});

describe('otherRoutesLine (02 §3.6 edge case 7)', () => {
  it('tells the customer the other routes come separately, without internal quote numbers', () => {
    expect(otherRoutesLine(['DXB → RUH (Q-1196)'], 'en')).toBe(
      'Your request also asks about DXB → RUH: we will send that price separately.',
    );
    expect(otherRoutesLine(['DXB → RUH (Q-1196)', 'DXB → JED (Q-1197)'], 'en')).toBe(
      'Your request also asks about DXB → RUH, DXB → JED: we will send those prices separately.',
    );
    expect(otherRoutesLine(['DXB → RUH (Q-1196)'], 'ar')).toContain('DXB → RUH');
    expect(otherRoutesLine([], 'en')).toBeNull();
  });
});
