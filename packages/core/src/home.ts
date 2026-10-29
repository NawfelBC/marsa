import type { ApprovalKind } from './enums';
import type { CatchKind } from './live';
import { needsAttention, type ShipmentState } from './shipments';
import { addDays, localDateString } from './time';

// Home's numbers (FEATURES-WOW §7), all from data: the decisions waiting split by type, the shipments on
// track (the same rule as the Shipments "Needs attention" tab, so the two never disagree), and the money
// protected as the sum of concrete, linked catches. Nothing here estimates anything.

export const DECISION_GROUPS = ['quotes', 'documents', 'invoices', 'replies'] as const;
export type DecisionGroup = (typeof DECISION_GROUPS)[number];

const GROUP_OF: Record<ApprovalKind, DecisionGroup> = {
  send_quote: 'quotes',
  send_followup: 'quotes',
  send_rate_requests: 'quotes',
  submit_tender: 'quotes',
  resolve_mismatch: 'documents',
  send_chase: 'documents',
  link_message: 'documents',
  post_supplier_invoice: 'invoices',
  bill_unbilled_cost: 'invoices',
  send_payment_reminder: 'invoices',
  send_email: 'replies',
  send_whatsapp: 'replies',
};

const GROUP_WORDS: Record<DecisionGroup, [string, string]> = {
  quotes: ['quote', 'quotes'],
  documents: ['document', 'documents'],
  invoices: ['invoice', 'invoices'],
  replies: ['reply', 'replies'],
};

export interface DecisionSplit {
  total: number;
  groups: Array<{ group: DecisionGroup; count: number; label: string }>;
  /** "oldest waiting 1 h", or null with nothing waiting. */
  oldestMinutes: number | null;
}

/** "7 decisions waiting · oldest waiting 1 h", split into quotes, documents, invoices and replies. */
export function decisionSplit(
  pending: Array<{ kind: ApprovalKind; createdAt: Date }>,
  now: Date,
): DecisionSplit {
  const counts = new Map<DecisionGroup, number>();
  for (const p of pending) counts.set(GROUP_OF[p.kind], (counts.get(GROUP_OF[p.kind]) ?? 0) + 1);
  const oldest = pending.reduce<Date | null>(
    (o, p) => (o === null || p.createdAt < o ? p.createdAt : o),
    null,
  );
  return {
    total: pending.length,
    groups: DECISION_GROUPS.filter((g) => counts.has(g)).map((g) => {
      const n = counts.get(g)!;
      return { group: g, count: n, label: `${n} ${GROUP_WORDS[g][n === 1 ? 0 : 1]}` };
    }),
    oldestMinutes: oldest ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 60_000)) : null,
  };
}

/** "1 h", "25 min", "2 days": how long the oldest decision has waited. */
export function waitedText(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (24 * 60))} days`;
}

/** Shipments on track: the active ones that do not need attention (the Shipments tab's own rule). */
export function onTrack(rows: Array<{ needsAttention: boolean }>): {
  active: number;
  onTrack: number;
  attention: number;
} {
  const attention = rows.filter((r) => r.needsAttention).length;
  return { active: rows.length, onTrack: rows.length - attention, attention };
}

/** "4 shipments need you today", split by why (§7): the same rows the Shipments "Needs attention" tab lists. */
export interface NeedYou {
  total: number;
  /** Crit: a blocking document missing, free time over, a blocked flag. */
  urgent: number;
  /** Warn: a failed check, papers requested, one free day left. */
  toCheck: number;
  /** An open approval tied to the shipment. */
  waiting: number;
}

type AttentionState = Pick<ShipmentState, 'urgency' | 'tone'>;

/** The status colour of an attention card: urgent red, to check amber, waiting on you blue. */
export function attentionTone(state: AttentionState): 'crit' | 'warn' | 'info' {
  if (state.urgency === 3) return 'info';
  return state.tone === 'crit' ? 'crit' : 'warn';
}

export function needYou(states: AttentionState[]): NeedYou {
  const split: NeedYou = { total: 0, urgent: 0, toCheck: 0, waiting: 0 };
  for (const s of states) {
    if (!needsAttention(s)) continue;
    split.total++;
    const tone = attentionTone(s);
    if (tone === 'info') split.waiting++;
    else if (tone === 'crit') split.urgent++;
    else split.toCheck++;
  }
  return split;
}

/** "1 urgent · 2 to check · 1 waiting on you", leaving out what is zero. */
export function needYouText(split: NeedYou): string {
  const parts = [
    split.urgent > 0 ? `${split.urgent} urgent` : null,
    split.toCheck > 0 ? `${split.toCheck} to check` : null,
    split.waiting > 0 ? `${split.waiting} waiting on you` : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(' · ') : 'Nothing needs you';
}

/**
 * The issue on an attention card: the shipment's own words, and for an approval the decision it waits
 * for ("Quote Q-1194 waiting for your approval").
 */
export function attentionIssue(
  state: Pick<ShipmentState, 'urgency' | 'needs'>,
  approval: { quoteNumber: string | null } | null = null,
): string {
  if (state.urgency !== 3) return state.needs;
  if (approval?.quoteNumber) return `Quote ${approval.quoteNumber} waiting for your approval`;
  return state.needs.replace(/ awaiting approval$/, ' waiting for your approval');
}

export interface Catch {
  kind: CatchKind;
  /** In the tenant's base currency, minor units, as code computed it. */
  amountMinor: number;
  at: Date;
  /** Where the catch is: the invoice or the shipment. */
  href: string;
  /** "Accounts Payable Officer flagged INV-20931 · Gulf Line Haulage" (code's words). */
  caption: string;
  /** For the Results list: what was caught, from whom, and where it stands now. */
  title?: string;
  party?: string | null;
  ref?: string | null;
  status?: string;
}

export interface MoneyProtected {
  today: number;
  month: number;
  /** Today's total by kind (every kind present, zero when nothing). */
  byKind: Record<CatchKind, number>;
  /** One total per local day, oldest first, ending today (the sparkline). */
  daily: Array<{ date: string; amountMinor: number }>;
  /** Today's items, newest first: what each amount is the sum of. */
  items: Catch[];
}

/**
 * Money protected (Home §7): today's and this month's totals, today's breakdown and the last `days` days,
 * each the plain sum of its linked catches.
 */
export function moneyProtected(catches: Catch[], now: Date, timeZone: string, days = 30): MoneyProtected {
  const today = localDateString(now, timeZone);
  const month = today.slice(0, 7);
  const byKind: Record<CatchKind, number> = { overcharge: 0, unbilled: 0, free_time: 0 };
  const perDay = new Map<string, number>();
  let todayTotal = 0;
  let monthTotal = 0;
  const items: Catch[] = [];
  for (const c of catches) {
    const date = localDateString(c.at, timeZone);
    perDay.set(date, (perDay.get(date) ?? 0) + c.amountMinor);
    if (date.slice(0, 7) === month && date <= today) monthTotal += c.amountMinor;
    if (date === today) {
      todayTotal += c.amountMinor;
      byKind[c.kind] += c.amountMinor;
      items.push(c);
    }
  }
  const first = addDays(today, -(days - 1));
  return {
    today: todayTotal,
    month: monthTotal,
    byKind,
    daily: Array.from({ length: days }, (_, i) => {
      const date = addDays(first, i);
      return { date, amountMinor: perDay.get(date) ?? 0 };
    }),
    items: items.sort((a, b) => b.at.getTime() - a.at.getTime()),
  };
}
