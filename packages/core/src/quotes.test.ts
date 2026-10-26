import { describe, expect, it } from 'vitest';
import { handoverCategory, usuallyPicks, type WonQuote } from './quotes';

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
