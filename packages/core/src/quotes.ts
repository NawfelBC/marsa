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

/**
 * A repeat request for a lane quoted to the same customer in the last 7 days (02 §3.6 edge case 9): the
 * reply names the earlier quote, as still valid when today's price is the same, else as superseded.
 */
export function repeatLine(input: {
  number: string;
  sentOn: string;
  validUntil: string;
  samePrice: boolean;
  language: 'en' | 'ar';
}): string {
  if (input.language === 'ar')
    return input.samePrice
      ? `هذا نفس عرضنا ${input.number} بتاريخ ${input.sentOn}، وما زال سارياً حتى ${input.validUntil}.`
      : `تغيّرت الأسعار منذ عرضنا ${input.number} بتاريخ ${input.sentOn}، وفيما يلي أسعار اليوم.`;
  return input.samePrice
    ? `This is the same as our quote ${input.number} of ${input.sentOn}, still valid until ${input.validUntil}.`
    : `Rates have changed since our quote ${input.number} of ${input.sentOn}; below are today's prices.`;
}

/**
 * Several routes in one request (02 §3.6 edge case 7): this reply prices the first; the customer is told
 * the others come separately, so a reply that answers one route never reads as the whole answer.
 * `routes` are the approver's labels ("DXB → RUH (Q-1196)"): the quote numbers are left out.
 */
export function otherRoutesLine(routes: readonly string[], language: 'en' | 'ar'): string | null {
  const names = routes.map((r) => r.replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean);
  if (names.length === 0) return null;
  const list = names.join(language === 'ar' ? '، ' : ', ');
  return language === 'ar'
    ? `يشمل طلبكم أيضاً: ${list}. سنرسل السعر لذلك في رسالة منفصلة.`
    : `Your request also asks about ${list}: we will send ${names.length > 1 ? 'those prices' : 'that price'} separately.`;
}

/** `line` as its own paragraph after the greeting ("Dear Hassan,"), or first when there is none. */
export function afterGreeting(body: string, line: string): string {
  const paragraphs = body.split(/\n\s*\n/);
  const greets =
    paragraphs.length > 1 &&
    /^(dear|hi|hello|good (morning|afternoon)|السلام|مرحب|عزيزي|السادة)/i.test(paragraphs[0]!.trim());
  return greets
    ? [paragraphs[0], line, ...paragraphs.slice(1)].join('\n\n')
    : [line, ...paragraphs].join('\n\n');
}
