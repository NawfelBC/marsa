import { describe, expect, it } from 'vitest';
import {
  actionFromInstruction,
  changeSignature,
  groupKey,
  patternCandidates,
  quotePreferences,
  ruleAllowed,
  type Correction,
} from './memory';

// Rule proposals (02 §4.1, D20): 3 of the last 4 similar corrections with the same change, and never a
// rule about prices, margins or VAT.

const at = (d: number) => new Date(Date.UTC(2026, 9, d, 8));
const quote = (order: string[], body = 'Dear Mr. Hassan') => ({
  options: order.map((id) => ({ id, label: `Option ${id}` })),
  message: { body },
});
const correction = (
  id: string,
  day: number,
  before: unknown,
  after: unknown,
  org = 'al-majid',
): Correction => ({
  id,
  crewRoleKey: 'pricing_officer',
  promptKey: 'quote.draft_reply',
  organizationId: org,
  before,
  after,
  createdAt: at(day),
});

describe('change signature', () => {
  it('a reorder of options is one change, whatever the positions', () => {
    expect(changeSignature(quote(['A', 'B']), quote(['B', 'A']))).toEqual(['options.id', 'options.label']);
    expect(changeSignature(quote(['A']), quote(['A'], 'Hello'))).toEqual(['message.body']);
    expect(changeSignature(quote(['A']), quote(['A']))).toEqual([]);
  });
});

describe('pattern candidates', () => {
  it('3 of the last 4 Al Majid corrections reorder the options: one candidate', () => {
    const list = [
      correction('1', 20, quote(['A', 'B']), quote(['B', 'A'])),
      correction('2', 21, quote(['A', 'B']), quote(['A', 'B'], 'Hi')),
      correction('3', 22, quote(['A', 'B']), quote(['B', 'A'])),
      correction('4', 23, quote(['C', 'D']), quote(['D', 'C'])),
      correction('old', 1, quote(['A']), quote(['A'], 'x')),
    ];
    const found = patternCandidates(list, new Set());
    expect(found).toHaveLength(1);
    expect(found[0]!.corrections.map((c) => c.id).sort()).toEqual(['1', '3', '4']);
    expect(found[0]!.organizationId).toBe('al-majid');
  });

  it('only 2 of the last 4 agree, other customers do not count, and a quiet group is skipped', () => {
    const list = [
      correction('1', 20, quote(['A', 'B']), quote(['B', 'A'])),
      correction('2', 21, quote(['A', 'B']), quote(['B', 'A']), 'zenith'),
      correction('3', 22, quote(['A', 'B']), quote(['B', 'A'])),
      correction('4', 23, quote(['A']), quote(['A'], 'Hi')),
      correction('5', 24, quote(['A']), quote(['A'], 'Hello')),
    ];
    expect(patternCandidates(list, new Set())).toEqual([]);
    const three = [
      correction('1', 20, quote(['A', 'B']), quote(['B', 'A'])),
      correction('2', 21, quote(['A', 'B']), quote(['B', 'A'])),
      correction('3', 22, quote(['A', 'B']), quote(['B', 'A'])),
    ];
    expect(patternCandidates(three, new Set([groupKey(three[0]!)]))).toEqual([]);
    expect(patternCandidates(three, new Set())).toHaveLength(1);
  });
});

describe('rules never set prices', () => {
  it.each<[string, boolean]>([
    ['Put the cheapest option first for Al Majid Trading', true],
    ["Address Al Majid Trading contacts as 'Mr. Hassan' and sign quotes from Faisal", true],
    ['Write "all-in" next to every price', true],
    ['Saudi road quotes: mention 1–2 days for Batha border clearance in the reply', true],
    ['Give Al Majid a 5% discount', false],
    ['Add AED 350 origin handling', false],
    ['Always charge VAT on storage', false],
    ['Reply to Al Fajr in Arabic', true],
    ['Add 1–2 days for Batha border clearance to all road freight quotes.', true],
    ['Add 350 to every quote', false],
    ['Add plus 1 to 2 days for Batha border clearance to every quote mentioning road transit.', true],
  ])('%s → %s', (instruction, allowed) => {
    expect(ruleAllowed(instruction)).toBe(allowed);
  });
});

describe('pattern candidates: the corners', () => {
  it('corrections that changed nothing never make a pattern; customer-less corrections group together', () => {
    const same = quote(['A']);
    const none = [1, 2, 3].map((d) => correction(`n${d}`, d, same, same));
    expect(patternCandidates(none, new Set())).toEqual([]);
    const general = [1, 2, 3].map((d) => ({
      ...correction(`g${d}`, d, quote(['A']), quote(['A'], 'Hi')),
      organizationId: null,
    }));
    expect(patternCandidates(general, new Set())[0]?.organizationId).toBeNull();
  });
});

describe('rules applied by code (02 §4.1)', () => {
  it.each([
    ['Put the cheapest option first for Al Majid Trading', { optionOrder: 'cheapest_first' }],
    ['List the lowest-priced option first', { optionOrder: 'cheapest_first' }],
    ['Show the fastest option first for Oasis', { optionOrder: 'fastest_first' }],
    ['Quote Horizon Foods in USD', { quoteCurrency: 'USD' }],
    [
      'Send quotes to Bluewave in EUR with the cheapest option first',
      { optionOrder: 'cheapest_first', quoteCurrency: 'EUR' },
    ],
    ["Write 'all-in' next to every price", null],
    ['Prices in USD are shown with two decimals', null],
    ['Never put the cheapest option first for Oasis', null],
    ["Don't quote in AED for Horizon", null],
    ['Cheapest is slow for them; list the fastest first', { optionOrder: 'fastest_first' }],
  ] as const)('%s', (instruction, expected) => expect(actionFromInstruction(instruction)).toEqual(expected));

  it('the newest rule wins per field, and unreadable actions are skipped', () => {
    expect(
      quotePreferences([
        { optionOrder: 'fastest_first' },
        { optionOrder: 'cheapest_first', quoteCurrency: 'USD' },
        { optionOrder: 'by_mood' },
        null,
      ]),
    ).toEqual({ optionOrder: 'fastest_first', quoteCurrency: 'USD' });
    expect(quotePreferences([])).toEqual({});
  });
});
