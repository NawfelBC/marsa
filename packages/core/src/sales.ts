import type { QuoteStatus, Weekday } from './enums';
import { median } from './metrics';
import { addDays, localDateString, weekdayOf } from './time';

// The Sales Coordinator's rules (02 §3.8), all code: which sent quotes get a follow-up and when, when a
// quote expires, what to do with the customer's answer as the AI read it, and which regular customers
// went quiet. The AI only words the follow-ups and reads the replies.

export interface BusinessCalendar {
  timeZone: string;
  workingDays: Weekday[];
  /** ISO dates. */
  publicHolidays: string[];
}

/** Working days after `from`'s local date, up to and including `to`'s (Friday → Monday is one). */
export function businessDaysBetween(from: Date, to: Date, cal: BusinessCalendar): number {
  let day = localDateString(from, cal.timeZone);
  const last = localDateString(to, cal.timeZone);
  let count = 0;
  // Bounded: follow-ups look a few weeks back at most.
  for (let i = 0; i < 400 && day < last; i++) {
    day = addDays(day, 1);
    if (cal.workingDays.includes(weekdayOf(day)) && !cal.publicHolidays.includes(day)) count++;
  }
  return count;
}

export interface FollowupQuote {
  status: QuoteStatus;
  sentAt: Date | null;
  /** YYYY-MM-DD, inclusive. */
  validUntil: string | null;
  followupCount: number;
  lastFollowupAt: Date | null;
  /** The customer's latest message in the quote's thread (auto-replies excluded). */
  lastInboundAt: Date | null;
  /** A revised quote replaced it: only the latest gets follow-ups. */
  superseded: boolean;
  /** "We'll come back to you next week": no follow-up before. */
  snoozedUntil: Date | null;
  /** A follow-up is already waiting for approval. */
  openFollowup: boolean;
}

export type FollowupVerdict =
  | { due: true; reason: 'first' | 'second' }
  | {
      due: false;
      reason:
        | 'not_open'
        | 'superseded'
        | 'expired'
        | 'answered'
        | 'max_reached'
        | 'pending'
        | 'snoozed'
        | 'too_soon';
    };

/**
 * Whether a sent quote gets a follow-up now (02 §3.8 step 1): no answer in its thread since sending, the
 * business days since sending (or since the last follow-up) have passed, fewer than the maximum, still
 * valid, not replaced and not snoozed.
 */
export function followupDue(
  q: FollowupQuote,
  now: Date,
  s: { followUpAfterBusinessDays: number; secondFollowUpAfterBusinessDays: number; maxFollowUps: number },
  cal: BusinessCalendar,
): FollowupVerdict {
  if (q.status !== 'sent' || !q.sentAt) return { due: false, reason: 'not_open' };
  if (q.superseded) return { due: false, reason: 'superseded' };
  if (q.validUntil && q.validUntil < localDateString(now, cal.timeZone))
    return { due: false, reason: 'expired' };
  if (q.lastInboundAt && q.lastInboundAt > q.sentAt) return { due: false, reason: 'answered' };
  if (q.followupCount >= s.maxFollowUps) return { due: false, reason: 'max_reached' };
  if (q.openFollowup) return { due: false, reason: 'pending' };
  if (q.snoozedUntil && q.snoozedUntil > now) return { due: false, reason: 'snoozed' };
  const first = q.followupCount === 0;
  const since = first ? q.sentAt : (q.lastFollowupAt ?? q.sentAt);
  const wait = first ? s.followUpAfterBusinessDays : s.secondFollowUpAfterBusinessDays;
  if (businessDaysBetween(since, now, cal) < wait) return { due: false, reason: 'too_soon' };
  return { due: true, reason: first ? 'first' : 'second' };
}

/** A sent quote past its validity expires (02 §3.8 step 4): counted as not won. */
export function quoteExpired(
  q: { status: QuoteStatus; validUntil: string | null },
  now: Date,
  timeZone: string,
): boolean {
  return q.status === 'sent' && q.validUntil !== null && q.validUntil < localDateString(now, timeZone);
}

export type LostReason =
  | 'price'
  | 'transit_time'
  | 'service'
  | 'went_with_competitor'
  | 'shipment_cancelled'
  | 'no_response'
  | 'other';

/** Below this, an outcome the AI read is proposed to a person instead of recorded (06 §8.3). */
export const OUTCOME_ACCEPTED = 0.85;

export type OutcomeAction =
  | { kind: 'won'; optionIndex: number | null; apply: boolean }
  | { kind: 'lost'; reason: LostReason; apply: boolean }
  | { kind: 'revision' }
  | { kind: 'open' }
  | { kind: 'question' };

/**
 * What to do with the customer's answer (02 §3.8 replies): a sure "yes" with a known option or a sure
 * "no" is recorded; anything less sure is shown to the salesperson to confirm; a request for a better
 * price goes to the Pricing Officer; a question goes to a person.
 */
export function outcomeAction(
  c: {
    outcome: 'won' | 'lost' | 'still_open' | 'needs_revision' | 'unclear';
    chosenOptionLabel: string | null;
    lostReason: LostReason | null;
    confidence: number;
  },
  optionLabels: string[],
): OutcomeAction {
  const sure = c.confidence >= OUTCOME_ACCEPTED;
  switch (c.outcome) {
    case 'won': {
      const index = c.chosenOptionLabel === null ? -1 : optionLabels.indexOf(c.chosenOptionLabel);
      const optionIndex = index >= 0 ? index : optionLabels.length === 1 ? 0 : null;
      return { kind: 'won', optionIndex, apply: sure && optionIndex !== null };
    }
    case 'lost':
      return { kind: 'lost', reason: c.lostReason ?? 'other', apply: sure };
    case 'needs_revision':
      return { kind: 'revision' };
    case 'still_open':
      return { kind: 'open' };
    default:
      return { kind: 'question' };
  }
}

const DAY = 86_400_000;
const SIX_MONTHS = 182.5 * DAY;

export interface DormantVerdict {
  /** Ships at least `minShipmentsPerMonth` in its usual rhythm. */
  regular: boolean;
  quiet: boolean;
  /** Shipments per month over the six months up to the last shipment. */
  perMonth: number;
  /** Median days between shipments. */
  usualIntervalDays: number | null;
  daysSinceLast: number | null;
}

/**
 * A regular customer gone quiet (02 §3.8): its usual rhythm is measured over the six months up to its
 * last shipment (the months before it stopped); quiet when the days since the last shipment pass both
 * `minGapDays` and `gapMultiplier` × the median interval.
 */
export function dormantCustomer(
  shipmentDates: Date[],
  now: Date,
  s: { minShipmentsPerMonth: number; gapMultiplier: number; minGapDays: number },
): DormantVerdict {
  const sorted = [...shipmentDates].sort((a, b) => b.getTime() - a.getTime());
  const last = sorted[0];
  if (!last)
    return { regular: false, quiet: false, perMonth: 0, usualIntervalDays: null, daysSinceLast: null };
  const inRhythm = sorted.filter((d) => d.getTime() > last.getTime() - SIX_MONTHS);
  const perMonth = inRhythm.length / 6;
  const gaps = inRhythm.slice(1).map((d, i) => (inRhythm[i]!.getTime() - d.getTime()) / DAY);
  const usual = median(gaps);
  const daysSinceLast = Math.floor((now.getTime() - last.getTime()) / DAY);
  const regular = perMonth >= s.minShipmentsPerMonth && usual !== null;
  const threshold = Math.max(s.minGapDays, s.gapMultiplier * (usual ?? 0));
  return {
    regular,
    quiet: regular && daysSinceLast > threshold,
    perMonth,
    usualIntervalDays: usual === null ? null : Math.round(usual),
    daysSinceLast,
  };
}

/** Lost volume (02 §3.8): high from 4 a month or a top-20% customer by revenue, medium from 2, else low. */
export function lostVolume(perMonth: number, topByRevenue: boolean): 'high' | 'medium' | 'low' {
  if (perMonth >= 4 || topByRevenue) return 'high';
  return perMonth >= 2 ? 'medium' : 'low';
}

/**
 * The top 20% of customers (02 §3.8 lost volume): by invoiced revenue when the tenant has receivables,
 * else by shipments a month among the regular customers (no invoices yet, e.g. before accounting is
 * connected).
 */
export function topCustomers(
  revenue: Map<string, number>,
  regulars: Array<{ id: string; perMonth: number }>,
): Set<string> {
  const byRevenue = [...revenue.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const ranked =
    byRevenue.length > 0
      ? byRevenue.map(([id]) => id)
      : [...regulars].sort((a, b) => b.perMonth - a.perMonth).map((r) => r.id);
  return new Set(ranked.slice(0, Math.max(1, Math.ceil(ranked.length * 0.2))));
}

/** "6 containers / month", "4 air shipments / month". */
export function usuallyShipsText(perMonth: number, unit: string): string {
  const n = Math.max(1, Math.round(perMonth));
  return `${n} ${unit}${n === 1 ? '' : 's'} / month`;
}

/** One check-in per customer per 30 days; a check-in dismissed as "seasonal" waits until its snooze ends. */
export function checkinAllowed(lastCheckinAt: Date | null, snoozedUntil: Date | null, now: Date): boolean {
  if (snoozedUntil && snoozedUntil > now) return false;
  return !lastCheckinAt || now.getTime() - lastCheckinAt.getTime() >= 30 * DAY;
}
