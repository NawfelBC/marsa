import type { QuoteStatus } from '@marsa/core/enums';
import { clockTime, formatDuration, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import {
  amountText,
  cardState,
  laneText,
  pipelineColumn,
  weightText,
  type CardState,
  type PipelineColumn,
  customerAskedFrom,
} from '@marsa/core/pipeline';
import { localDateString } from '@marsa/core/time';
import type { pipelineRepo, salesRepo } from '@marsa/db';

// Quote cards as the Quotes pipeline shows them (02 §2.9, Quotes mockup): state line, customer, lane with
// weight, then the amount or the extra line ("3 of 4 rates in", "No reply in 2 days").

export interface CardView {
  id: string;
  number: string;
  href: string;
  column: PipelineColumn | null;
  state: CardState;
  title: string;
  /** "Air · DXB → FRA · 480 kg". */
  lane: string;
  amount: string | null;
  /** Shown under the lane when there is no amount, else after it on a phone. */
  detail: string | null;
  /** When it last moved (sent, replied to, decided): orders "Recently moved". */
  movedAt: Date;
}

export function cardView(
  card: pipelineRepo.PipelineCard,
  now: Date,
  timeZone: string,
  homeCountry: string,
): CardView {
  const weight = weightText(card.chargeableWeightKg ?? numberOr(card.cargo.grossWeightKg));
  const lane = [laneText(card, homeCountry), weight].filter(Boolean).join(' · ');
  const movedAt = card.outcomeAt ?? card.customerReply?.at ?? card.sentAt ?? card.createdAt;
  return {
    id: card.id,
    number: card.number,
    // A quote waiting on a decision opens that decision (the mockup's Al Majid card opens Approvals).
    href: card.pendingApprovalId ? `/app/approvals/${card.pendingApprovalId}` : `/app/quotes/${card.id}`,
    column: pipelineColumn(card),
    state: cardState(card, now, timeZone),
    title: card.customerName ? displayOrganizationName(card.customerName) : 'Customer to confirm',
    lane,
    amount: amountText(card.options, card.selectedOptionIndex),
    detail: cardState(card, now, timeZone).detail,
    movedAt,
  };
}

const numberOr = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export interface Columns {
  drafted: CardView[];
  sent: CardView[];
  followedUp: CardView[];
}

/** The open quotes by column, each newest first (the order the repository returns). */
export function openColumns(cards: CardView[]): Columns {
  return {
    drafted: cards.filter((c) => c.column === 'drafted'),
    sent: cards.filter((c) => c.column === 'sent'),
    followedUp: cards.filter((c) => c.column === 'followed_up'),
  };
}

/** The phone's "Recently moved": sent, followed-up and won quotes by their last move, newest first. */
export function recentlyMoved(columns: Columns, won: CardView[], limit: number): CardView[] {
  return [...columns.sent, ...columns.followedUp, ...won]
    .sort((a, b) => b.movedAt.getTime() - a.movedAt.getTime())
    .slice(0, limit);
}

/** Width of a reply-speed bar: the mockup draws 34% as two thirds of the track. */
export function speedBarWidth(percent: number | null): number {
  return percent === null ? 0 : Math.min(100, percent * 2);
}

/** "+9% vs September", "−3 points vs last week"; null when there is nothing to compare. */
export function deltaText(value: number | null, unit: '%' | ' points', against: string): string | null {
  if (value === null) return null;
  const sign = value > 0 ? '+' : value < 0 ? '−' : '±';
  return `${sign}${Math.abs(value)}${unit} vs ${against}`;
}

export interface TimelineStep {
  id: string;
  title: string;
  meta: string | null;
  state: 'done' | 'now' | 'todo';
}

interface TimelineQuote {
  status: QuoteStatus;
  requestReceivedAt: Date | null;
  sentAt: Date | null;
  firstReplySeconds: number | null;
  followupCount: number;
  lastFollowupAt: Date | null;
  outcomeAt: Date | null;
  outcomeReason: string | null;
}

interface Decision {
  kind: string;
  status: string;
  edited: boolean;
  createdAt: Date;
  decidedAt: Date | null;
  decidedByName: string | null;
}

const REASON: Record<string, string> = { price: 'price', transit_time: 'transit time', service: 'service' };

/** Requested → drafted → approved → sent → follow-ups → outcome, the first open step marked "now". */
export function quoteTimeline(q: TimelineQuote, decisions: Decision[], timeZone: string): TimelineStep[] {
  const when = (d: Date | null) => (d ? `${shortDate(d, timeZone)}, ${clockTime(d, timeZone)}` : null);
  const draft = decisions.find((d) => d.kind === 'send_quote');
  const followup = decisions.find((d) => d.kind === 'send_followup' && d.status === 'pending');
  const decided = ['won', 'lost', 'expired', 'cancelled'].includes(q.status);
  const steps: Array<Omit<TimelineStep, 'state'> & { done: boolean }> = [
    {
      id: 'requested',
      title: 'Requested',
      meta: when(q.requestReceivedAt),
      done: q.requestReceivedAt !== null,
    },
  ];
  if (draft || q.sentAt) {
    steps.push({
      id: 'drafted',
      title: 'Drafted by the Pricing Officer',
      meta: when(draft?.createdAt ?? null),
      done: true,
    });
  } else if (q.status === 'draft' && customerAskedFrom(decisions) === 'drafted') {
    steps.push({
      id: 'asked',
      title: 'Question for the customer, waiting for approval',
      meta: null,
      done: false,
    });
  } else if (q.status === 'draft' && customerAskedFrom(decisions) === 'sent') {
    const ask = decisions.find((d) => d.kind === 'send_email' || d.kind === 'send_whatsapp');
    steps.push({
      id: 'asked',
      title: 'Asked the customer for the missing details',
      meta: when(ask?.decidedAt ?? null),
      done: true,
    });
    steps.push({ id: 'drafted', title: 'Waiting for the customer’s details', meta: null, done: false });
  } else {
    const waiting = q.status === 'needs_rates' ? 'Waiting for partner rates' : 'Being drafted';
    steps.push({ id: 'drafted', title: waiting, meta: null, done: false });
  }
  if (draft && draft.status === 'rejected') {
    steps.push({
      id: 'approved',
      title: `Rejected by ${draft.decidedByName ?? 'a person'}`,
      meta: when(draft.decidedAt),
      done: true,
    });
  } else if (draft?.decidedAt || q.sentAt) {
    const by = draft?.decidedByName ? ` by ${draft.decidedByName}` : '';
    steps.push({
      id: 'approved',
      title: `${draft?.edited ? 'Approved with edits' : 'Approved'}${by}`,
      meta: when(draft?.decidedAt ?? null),
      done: true,
    });
  } else {
    steps.push({ id: 'approved', title: 'Waiting for approval', meta: null, done: false });
  }
  steps.push({
    id: 'sent',
    title: 'Sent',
    meta: q.sentAt
      ? [
          when(q.sentAt),
          q.firstReplySeconds !== null ? `first reply ${formatDuration(q.firstReplySeconds)}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null,
    done: q.sentAt !== null,
  });
  if (q.followupCount > 0) {
    steps.push({
      id: 'followed_up',
      title: `Followed up ${q.followupCount === 1 ? 'once' : `${q.followupCount} times`}`,
      meta: q.lastFollowupAt ? `last ${when(q.lastFollowupAt)}` : null,
      done: true,
    });
  } else if (followup && !decided) {
    steps.push({ id: 'followed_up', title: 'Follow-up drafted', meta: null, done: false });
  } else {
    // Decided without one: the step is closed, and says so.
    steps.push({
      id: 'followed_up',
      title: decided ? 'Not followed up' : 'Followed up',
      meta: null,
      done: decided,
    });
  }
  const outcome =
    q.status === 'won'
      ? 'Won'
      : q.status === 'lost'
        ? q.outcomeReason
          ? `Lost on ${REASON[q.outcomeReason] ?? q.outcomeReason.replace(/_/g, ' ')}`
          : 'Lost'
        : q.status === 'expired'
          ? 'Expired without an answer'
          : q.status === 'cancelled'
            ? 'Cancelled'
            : 'Won or lost';
  steps.push({ id: 'outcome', title: outcome, meta: decided ? when(q.outcomeAt) : null, done: decided });
  const firstOpen = steps.findIndex((s) => !s.done);
  return steps.map(({ done, ...s }, i) => ({
    ...s,
    state: done ? 'done' : i === firstOpen ? 'now' : 'todo',
  }));
}

export interface QuietRow {
  id: string;
  organizationId: string;
  name: string;
  usually: string;
  /** "58 days ago", counted in the tenant's calendar days. */
  lastShipment: string;
  lostVolume: { label: string; tone: 'crit' | 'warn' | 'muted' };
  /** A check-in without a contact email cannot be put up for approval until one is added. */
  ready: boolean;
  draft: { subject: string | null; body: string; to: string | null };
}

const LOST: Record<'high' | 'medium' | 'low', QuietRow['lostVolume']> = {
  high: { label: 'High', tone: 'crit' },
  medium: { label: 'Medium', tone: 'warn' },
  low: { label: 'Low', tone: 'muted' },
};

/** Whole local days between two instants (a shipment last Tuesday is "7 days ago" all day). */
export function localDaysBetween(from: Date, to: Date, timeZone: string): number {
  const day = (d: Date) => Date.parse(`${localDateString(d, timeZone)}T00:00:00Z`);
  return Math.round((day(to) - day(from)) / 86_400_000);
}

export function quietRow(
  c: Awaited<ReturnType<typeof salesRepo.openCheckins>>[number],
  now: Date,
  timeZone: string,
): QuietRow {
  const days = localDaysBetween(c.lastShipmentAt, now, timeZone);
  return {
    id: c.id,
    organizationId: c.organizationId,
    name: displayOrganizationName(c.name),
    usually: c.usually,
    lastShipment: days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`,
    lostVolume: LOST[c.lostVolume],
    ready: c.draft.to !== null,
    draft: { subject: c.draft.subject, body: c.draft.body, to: c.draft.to },
  };
}
