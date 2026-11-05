import type { Mode, QuoteStatus } from './enums';
import { formatMoney } from './format';
import { percentOf, shortDate, weekStartDate, type Period } from './metrics';
import { addDays, localDateString, localParts, zonedTime } from './time';

// The quote pipeline (02 §2.9): which column a quote sits in, the state line on its card, how its lane
// reads, and the period figures (win rate, win rate by reply speed, lost reasons). Pure, so the Quotes
// screen, the list view and seed:verify agree.

export type PipelineColumn = 'drafted' | 'sent' | 'followed_up' | 'won' | 'lost';

export interface PipelineQuote {
  status: QuoteStatus;
  sentAt: Date | null;
  outcomeAt: Date | null;
  outcomeReason: string | null;
  followupCount: number;
  handedToPersonReason: string | null;
  /** A follow-up is drafted and waiting for approval. */
  followupDrafted: boolean;
  /** The customer's latest message in the quote's thread after it went out. */
  customerReply: { at: Date; summary: string | null } | null;
  /** The open partner rate request: replies in over partners asked. */
  partnerRates: { replied: number; asked: number } | null;
  /**
   * The Pricing Officer asked the customer for missing details (02 §3.6 step 3): the question is
   * waiting for approval (`drafted`) or went out (`sent`).
   */
  customerAsked?: CustomerAsked;
}

export type CustomerAsked = 'drafted' | 'sent' | null;

const ASK_KINDS: ReadonlySet<string> = new Set(['send_email', 'send_whatsapp']);
const ASK_SENT: ReadonlySet<string> = new Set(['approved', 'executing', 'executed', 'copied']);

/** Whether a question to the customer is drafted or sent, from the decisions on the quote. */
export function customerAskedFrom(decisions: ReadonlyArray<{ kind: string; status: string }>): CustomerAsked {
  const asks = decisions.filter((d) => ASK_KINDS.has(d.kind));
  if (asks.some((d) => d.status === 'pending')) return 'drafted';
  if (asks.some((d) => ASK_SENT.has(d.status))) return 'sent';
  return null;
}

const DRAFTED: ReadonlySet<QuoteStatus> = new Set([
  'extracting',
  'pricing',
  'needs_rates',
  'draft',
  'pending_approval',
]);

/** The column, or null for expired and cancelled quotes (they only count in the figures). */
export function pipelineColumn(q: PipelineQuote): PipelineColumn | null {
  if (DRAFTED.has(q.status)) return 'drafted';
  if (q.status === 'won' || q.status === 'lost') return q.status;
  if (q.status !== 'sent') return null;
  return q.followupCount > 0 || q.followupDrafted || q.customerReply ? 'followed_up' : 'sent';
}

export interface CardState {
  label: string;
  tone: 'accent' | 'muted' | 'ok' | 'warn';
  detail: string | null;
}

const daysBetween = (from: Date, now: Date, timeZone: string) => {
  const a = Date.parse(`${localDateString(from, timeZone)}T00:00:00Z`);
  const b = Date.parse(`${localDateString(now, timeZone)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Sent 16 min ago", "Sent 2 h ago", "Sent yesterday", "Sent 3 days ago" (local days). */
function sentText(sentAt: Date, now: Date, timeZone: string): string {
  const days = daysBetween(sentAt, now, timeZone);
  if (days === 1) return 'Sent yesterday';
  if (days > 1) return `Sent ${days} days ago`;
  const minutes = Math.max(0, Math.floor((now.getTime() - sentAt.getTime()) / 60_000));
  if (minutes < 1) return 'Sent just now';
  return minutes < 60 ? `Sent ${minutes} min ago` : `Sent ${Math.floor(minutes / 60)} h ago`;
}

const REASON: Record<string, string> = {
  price: 'price',
  transit_time: 'transit time',
  service: 'service',
  other: 'other reasons',
};
const reasonText = (r: string) => REASON[r] ?? r.replace(/_/g, ' ');

/** Partners are still being asked for rates (or have not all replied). */
const waitingForRates = (q: PipelineQuote) =>
  q.status === 'needs_rates' || (q.partnerRates !== null && q.partnerRates.replied < q.partnerRates.asked);

/** The state line on a card ("Waiting for approval", "Follow-up drafted · No reply in 2 days"). */
export function cardState(q: PipelineQuote, now: Date, timeZone: string): CardState {
  const rates = q.partnerRates ? `${q.partnerRates.replied} of ${q.partnerRates.asked} rates in` : null;
  switch (pipelineColumn(q)) {
    case 'drafted': {
      // While partners are asked (needs_rates) the reason only says why ("Rates for this lane expire Sat
      // 31 Oct"): a real hand-over always sets the quote back to draft.
      if (q.handedToPersonReason && q.status !== 'needs_rates')
        return { label: 'With a person', tone: 'warn', detail: q.handedToPersonReason };
      if (waitingForRates(q)) return { label: 'Waiting for partner rates', tone: 'muted', detail: rates };
      if (q.status === 'pending_approval')
        return { label: 'Waiting for approval', tone: 'accent', detail: rates };
      // A request missing details waits on the customer, not on the Pricing Officer.
      if (q.status === 'draft' && q.customerAsked === 'drafted')
        return { label: 'Question for the customer', tone: 'accent', detail: 'Waiting for approval' };
      if (q.status === 'draft' && q.customerAsked === 'sent')
        return { label: 'Waiting for the customer’s details', tone: 'muted', detail: null };
      if (q.status === 'draft') return { label: 'Draft ready', tone: 'muted', detail: null };
      return { label: 'Being drafted', tone: 'muted', detail: null };
    }
    case 'followed_up': {
      const quiet = q.sentAt ? `No reply in ${plural(daysBetween(q.sentAt, now, timeZone), 'day')}` : null;
      if (q.customerReply)
        return { label: q.customerReply.summary ?? 'Customer replied', tone: 'muted', detail: null };
      if (q.followupDrafted) return { label: 'Follow-up drafted', tone: 'accent', detail: quiet };
      return { label: 'Followed up', tone: 'muted', detail: quiet };
    }
    case 'won':
      return q.outcomeAt && daysBetween(q.outcomeAt, now, timeZone) === 0
        ? { label: 'Booked today', tone: 'ok', detail: null }
        : {
            label: q.outcomeAt ? `Won ${shortDate(q.outcomeAt, timeZone)}` : 'Won',
            tone: 'ok',
            detail: null,
          };
    case 'lost':
      return {
        label: q.outcomeReason ? `Lost on ${reasonText(q.outcomeReason)}` : 'Lost',
        tone: 'muted',
        detail: null,
      };
    case 'sent':
      return { label: q.sentAt ? sentText(q.sentAt, now, timeZone) : 'Sent', tone: 'muted', detail: null };
    default:
      return { label: q.status === 'expired' ? 'Expired' : 'Cancelled', tone: 'muted', detail: null };
  }
}

/**
 * Who a quote is with (the Quotes list's "Handled by"): the Procurement Officer while partner rates come
 * in, the Pricing Officer while it is drafted and once it is sent, the Sales Coordinator from the first
 * follow-up or reply to the outcome (02 §3.6–§3.8).
 */
export function quoteHandledBy(
  q: PipelineQuote,
): 'pricing_officer' | 'procurement_officer' | 'sales_coordinator' {
  switch (pipelineColumn(q)) {
    case 'drafted':
      return waitingForRates(q) ? 'procurement_officer' : 'pricing_officer';
    case 'sent':
      return 'pricing_officer';
    default:
      return 'sales_coordinator';
  }
}

export interface LaneInput {
  mode: Mode | null;
  originCode: string | null;
  originName: string | null;
  destinationCode: string | null;
  destinationName: string | null;
  cargo: Record<string, unknown>;
}

const MODE_WORD: Record<Mode, string> = { air: 'Air', sea_fcl: 'Sea', sea_lcl: 'LCL', road: 'Road' };

/**
 * "Air · DXB → FRA", "Sea · Jebel Ali → Nairobi door". Air lanes read as people write them: the home
 * country's airports by their code, short foreign city names in full and long ones by code; other modes
 * by place names.
 */
export function laneText(q: LaneInput, homeCountry: string): string {
  if (!q.originCode && !q.originName) return 'Route to confirm';
  const place = (code: string | null, name: string | null) => {
    if (
      q.mode === 'air' &&
      code &&
      code.length === 5 &&
      (code.startsWith(homeCountry) || (name ?? '').length > 8)
    )
      return code.slice(2);
    return name ?? code ?? '?';
  };
  const word = modeWord(q);
  const to = `${place(q.destinationCode, q.destinationName)}${q.cargo.doorDelivery === true ? ' door' : ''}`;
  const route = `${place(q.originCode, q.originName)} → ${to}`;
  return word ? `${word} · ${route}` : route;
}

/** "Air", "Sea", "LCL", "Road" or "Breakbulk"; null while the mode is unknown. */
export function modeWord(q: Pick<LaneInput, 'mode' | 'cargo'>): string | null {
  return q.cargo.packageType === 'breakbulk' ? 'Breakbulk' : q.mode ? MODE_WORD[q.mode] : null;
}

/** The route by place names, as the desktop list reads it: "Dubai → Frankfurt", "Jebel Ali → Nairobi door". */
export function routeText(q: LaneInput): string {
  if (!q.originCode && !q.originName) return 'Route to confirm';
  const door = q.cargo.doorDelivery === true ? ' door' : '';
  return `${q.originName ?? q.originCode} → ${q.destinationName ?? q.destinationCode ?? '?'}${door}`;
}

/** "480 kg", "1.2 t" from 1,000 kg; null when unknown. */
export function weightText(kg: number | null): string | null {
  if (kg === null || !(kg > 0)) return null;
  const rounded = Math.round(kg);
  if (rounded < 1000 || kg < 1000) return `${rounded.toLocaleString('en-US')} kg`;
  // Tenths of a tonne, half up on whole kilograms (1,150 kg is 1.2 t; toFixed would give 1.1).
  return `${(Math.round(rounded / 100) / 10).toLocaleString('en-US')} t`;
}

/** The amount on a card: the option the customer took, else the recommended one, else the first. */
export function amountText(
  options: Array<Record<string, unknown>>,
  selectedIndex: number | null,
): string | null {
  const price = priceOf(options, selectedIndex);
  return price ? formatMoney(price.totalMinor, price.currency) : null;
}

/** The price a quote stands at: the selected option, else the recommended one, else the first. */
function priceOf(
  options: Array<Record<string, unknown>>,
  selectedIndex: number | null,
): { totalMinor: number; currency: string } | null {
  const option =
    (selectedIndex !== null ? options[selectedIndex] : undefined) ??
    options.find((o) => o.recommended === true) ??
    options[0];
  if (!option || typeof option.totalMinor !== 'number' || typeof option.currency !== 'string') return null;
  return { totalMinor: option.totalMinor, currency: option.currency };
}

const REVISION_STATE: Record<QuoteStatus, string> = {
  extracting: 'being prepared',
  pricing: 'being prepared',
  needs_rates: 'being prepared',
  draft: 'being prepared',
  pending_approval: 'waiting for approval',
  sent: 'sent',
  won: 'won',
  lost: 'lost',
  expired: 'expired',
  cancelled: 'cancelled',
};

/**
 * A sent quote revised as another (a carrier's new surcharge, "can you do better?"): the parent stays as the
 * customer has it, so its page says what the revision costs and where it stands.
 */
export function revisionNote(
  parent: { options: Array<Record<string, unknown>>; selectedOptionIndex: number | null },
  child: { options: Array<Record<string, unknown>>; selectedOptionIndex: number | null; status: QuoteStatus },
): { state: string; price: string | null; change: string | null } {
  const before = priceOf(parent.options, parent.selectedOptionIndex);
  const after = priceOf(child.options, child.selectedOptionIndex);
  const delta =
    before && after && before.currency === after.currency ? after.totalMinor - before.totalMinor : 0;
  return {
    state: REVISION_STATE[child.status],
    price: after ? formatMoney(after.totalMinor, after.currency) : null,
    change:
      delta === 0 || !after
        ? null
        : `${formatMoney(Math.abs(delta), after.currency)} ${delta > 0 ? 'more' : 'less'}`,
  };
}

export interface DecidedQuote {
  status: 'won' | 'lost' | 'expired';
  firstReplySeconds: number | null;
}

/** Won over won + lost + expired, in whole percent (02 §2.9). */
export function winRate(decided: Array<{ status: string }>): number | null {
  return percentOf(decided.filter((d) => d.status === 'won').length, decided.length);
}

const BANDS = [
  { key: 'under_30', label: 'Under 30 min', from: 0, to: 1800 },
  { key: '30_120', label: '30 min – 2 h', from: 1800, to: 7200 },
  { key: 'over_120', label: 'Over 2 h', from: 7200, to: Infinity },
] as const;

/** Win rate by first-reply speed; a band with fewer than 5 decided quotes has not enough data. */
export function winRateBySpeed(decided: DecidedQuote[]) {
  return BANDS.map((b) => {
    const inBand = decided.filter(
      (d) => d.firstReplySeconds !== null && d.firstReplySeconds >= b.from && d.firstReplySeconds < b.to,
    );
    const won = inBand.filter((d) => d.status === 'won').length;
    return {
      key: b.key,
      label: b.label,
      decided: inBand.length,
      won,
      percent: inBand.length >= 5 ? percentOf(won, inBand.length) : null,
    };
  });
}

/** "Top reason: price (24), then transit time (9)" from the lost quotes' reasons. */
export function lostSummary(reasons: Array<string | null>): string | null {
  const counts = new Map<string, number>();
  for (const r of reasons) if (r) counts.set(r, (counts.get(r) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  if (top.length === 0) return null;
  const [first, second] = top;
  return `Top reason: ${reasonText(first![0])} (${first![1]})${
    second ? `, then ${reasonText(second[0])} (${second[1]})` : ''
  }`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export interface PipelinePeriod {
  kind: 'week' | 'month';
  label: string;
  previousLabel: string;
  current: Period;
  previous: Period;
}

/**
 * The Quotes period control: this week or this month so far, compared with the whole previous week or
 * month ("+9% vs September" compares October so far with all of September, 09 §1.5).
 */
export function pipelinePeriod(kind: 'week' | 'month', now: Date, timeZone: string): PipelinePeriod {
  const today = localDateString(now, timeZone);
  if (kind === 'week') {
    const monday = weekStartDate(today);
    const start = zonedTime(monday, '00:00', timeZone);
    return {
      kind,
      label: 'This week',
      previousLabel: 'last week',
      current: { start, end: now },
      previous: { start: zonedTime(addDays(monday, -7), '00:00', timeZone), end: start },
    };
  }
  const { year, month } = localParts(now, timeZone);
  const first = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const start = zonedTime(first(year, month), '00:00', timeZone);
  return {
    kind,
    label: MONTHS[month - 1]!,
    previousLabel: MONTHS[prevMonth - 1]!,
    current: { start, end: now },
    previous: { start: zonedTime(first(prevYear, prevMonth), '00:00', timeZone), end: start },
  };
}
