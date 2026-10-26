// Quote facts shown to the person deciding (02 §2.5.2 "This customer"): computed from the customer's
// won quotes, never guessed.

export interface WonQuote {
  options: Array<{ totalMinor?: unknown; transitDays?: unknown; routing?: unknown }>;
  selectedOptionIndex: number | null;
}

export type UsualPick = 'cheapest' | 'fastest' | 'direct' | 'no_pattern' | 'no_history';

export const USUAL_PICK_LABEL: Record<UsualPick, string> = {
  cheapest: 'Cheapest option',
  fastest: 'Fastest option',
  direct: 'Direct routing',
  no_pattern: 'No clear pattern',
  no_history: 'No history yet',
};

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * What the customer usually picks among several options: a choice made in at least 60 % of the won quotes
 * that offered a real choice. Fewer than 3 such quotes is "no history yet".
 */
export function usuallyPicks(won: WonQuote[]): UsualPick {
  const choices = won.filter(
    (q) => q.options.length > 1 && q.selectedOptionIndex !== null && q.selectedOptionIndex < q.options.length,
  );
  if (choices.length < 3) return 'no_history';
  const share = (test: (q: WonQuote) => boolean) => choices.filter(test).length / choices.length;
  const picked = (q: WonQuote) => q.options[q.selectedOptionIndex!]!;
  const cheapest = share((q) => {
    const totals = q.options.map((o) => num(o.totalMinor));
    const mine = num(picked(q).totalMinor);
    return mine !== null && totals.every((t) => t === null || mine <= t);
  });
  const fastest = share((q) => {
    const days = q.options.map((o) => num(o.transitDays));
    const mine = num(picked(q).transitDays);
    return mine !== null && days.every((d) => d === null || mine <= d);
  });
  const direct = share((q) => picked(q).routing === 'direct');
  const best = Math.max(cheapest, fastest, direct);
  if (best < 0.6) return 'no_pattern';
  return best === cheapest ? 'cheapest' : best === fastest ? 'fastest' : 'direct';
}

export type HandoverCategory = 'hazardous' | 'oversize' | 'no_rate' | 'other';

export const HANDOVER_LABEL: Record<HandoverCategory, string> = {
  hazardous: 'hazardous',
  oversize: 'oversize',
  no_rate: 'no rate',
  other: 'other',
};

/** Why a person priced a quote, grouped for the Pricing Officer page ("hazardous, oversize or no rate"). */
export function handoverCategory(reason: string): HandoverCategory {
  if (/hazard|dangerous|\bUN\s?\d{4}\b/i.test(reason)) return 'hazardous';
  if (/oversize|overweight|out of gauge/i.test(reason)) return 'oversize';
  if (/no rate|needs rates|without a rate/i.test(reason)) return 'no_rate';
  return 'other';
}
