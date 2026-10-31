import type { Mode, QuoteStatus } from '@marsa/core/enums';
import type { Period } from '@marsa/core/metrics';
import {
  customerAskedFrom,
  pipelineColumn,
  type PipelineColumn,
  type PipelineQuote,
} from '@marsa/core/pipeline';
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, messages, organizations, quotes, rateRequestRecipients, rateRequests } from '../schema';

// The Quotes list (02 §2.9, design/screens/Quotes): its views with what each row needs (a drafted
// follow-up, the customer's reply, partner rates in), the counts on its tabs, and the period figures behind
// the side panel. Stage and wording rules are in core `pipeline`.

const OPEN: QuoteStatus[] = ['extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval', 'sent'];
const DECIDED: QuoteStatus[] = ['won', 'lost', 'expired'];

const within = (column: Parameters<typeof gte>[0], period: Period) =>
  and(gte(column, period.start), lt(column, period.end));

export interface PipelineCard extends PipelineQuote {
  id: string;
  number: string;
  customerId: string | null;
  customerName: string | null;
  mode: Mode | null;
  originCode: string | null;
  originName: string | null;
  destinationCode: string | null;
  destinationName: string | null;
  cargo: Record<string, unknown>;
  chargeableWeightKg: number | null;
  options: Array<Record<string, unknown>>;
  selectedOptionIndex: number | null;
  createdAt: Date;
  /** The decision waiting on this quote (its draft, or a drafted follow-up). */
  pendingApprovalId: string | null;
}

const cardColumns = {
  id: quotes.id,
  number: quotes.number,
  status: quotes.status,
  customerId: quotes.customerId,
  customerName: organizations.name,
  mode: quotes.mode,
  originCode: quotes.originCode,
  originName: quotes.originName,
  destinationCode: quotes.destinationCode,
  destinationName: quotes.destinationName,
  cargo: quotes.cargo,
  chargeableWeightKg: quotes.chargeableWeightKg,
  options: quotes.options,
  selectedOptionIndex: quotes.selectedOptionIndex,
  sentAt: quotes.sentAt,
  outcomeAt: quotes.outcomeAt,
  outcomeReason: quotes.outcomeReason,
  followupCount: quotes.followupCount,
  handedToPersonReason: quotes.handedToPersonReason,
  requestMessageId: quotes.requestMessageId,
  createdAt: quotes.createdAt,
};

type CardRow = {
  id: string;
  number: string;
  status: QuoteStatus;
  customerId: string | null;
  customerName: string | null;
  mode: Mode | null;
  originCode: string | null;
  originName: string | null;
  destinationCode: string | null;
  destinationName: string | null;
  cargo: Record<string, unknown>;
  chargeableWeightKg: string | number | null;
  options: Array<Record<string, unknown>>;
  selectedOptionIndex: number | null;
  sentAt: Date | null;
  outcomeAt: Date | null;
  outcomeReason: string | null;
  followupCount: number;
  handedToPersonReason: string | null;
  requestMessageId: string | null;
  createdAt: Date;
};

/** What a card needs beyond the quote row: drafted follow-ups, the customer's reply, partner rates. */
async function withSignals(scope: TenantDb, rows: CardRow[]): Promise<PipelineCard[]> {
  const db = unwrap(scope);
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  // Pending decisions on these quotes: the quote itself, or a follow-up drafted for it.
  const pending = await db
    .select({ id: approvals.id, quoteId: approvals.subjectId, kind: approvals.kind })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        inArray(approvals.kind, ['send_quote', 'send_followup']),
        eq(approvals.status, 'pending'),
        eq(approvals.subjectType, 'quote'),
        inArray(approvals.subjectId, ids),
      ),
    )
    .orderBy(approvals.createdAt);
  const followupDrafted = new Set(pending.filter((p) => p.kind === 'send_followup').map((p) => p.quoteId));
  // Questions to the customer about missing details (02 §3.6 step 3), waiting or sent.
  const asks = await db
    .select({
      id: approvals.id,
      quoteId: approvals.subjectId,
      kind: approvals.kind,
      status: approvals.status,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        inArray(approvals.kind, ['send_email', 'send_whatsapp']),
        inArray(approvals.status, ['pending', 'approved', 'executing', 'executed', 'copied']),
        eq(approvals.subjectType, 'quote'),
        inArray(approvals.subjectId, ids),
      ),
    )
    .orderBy(approvals.createdAt);
  const approvalOf = new Map<string, string>();
  for (const p of pending) if (p.quoteId && !approvalOf.has(p.quoteId)) approvalOf.set(p.quoteId, p.id);

  // The customer's messages in each sent quote's thread, after it went out.
  const sent = rows.filter((r) => r.status === 'sent' && r.sentAt && r.requestMessageId);
  const requestThreads = sent.length
    ? await db
        .select({ id: messages.id, threadId: messages.threadId })
        .from(messages)
        .where(
          tenantWhere(
            scope,
            messages.tenantId,
            inArray(
              messages.id,
              sent.map((r) => r.requestMessageId!),
            ),
            isNotNull(messages.threadId),
          ),
        )
    : [];
  const threadOf = new Map(requestThreads.map((m) => [m.id, m.threadId!]));
  const threads = [...new Set(threadOf.values())];
  const inThreads = threads.length
    ? await db
        .select({
          threadId: messages.threadId,
          organizationId: messages.organizationId,
          receivedAt: messages.receivedAt,
          summary: messages.summary,
        })
        .from(messages)
        .where(
          tenantWhere(
            scope,
            messages.tenantId,
            eq(messages.direction, 'inbound'),
            eq(messages.source, 'live'),
            inArray(messages.threadId, threads),
          ),
        )
        .orderBy(desc(messages.receivedAt))
    : [];

  const rates = await db
    .select({
      quoteId: rateRequests.quoteId,
      asked: count(rateRequestRecipients.id),
      replied: sql<number>`count(*) filter (where ${rateRequestRecipients.status} = 'replied')::int`,
    })
    .from(rateRequests)
    .innerJoin(
      rateRequestRecipients,
      and(
        eq(rateRequestRecipients.rateRequestId, rateRequests.id),
        eq(rateRequestRecipients.tenantId, rateRequests.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        inArray(rateRequests.quoteId, ids),
        ne(rateRequests.status, 'closed'),
      ),
    )
    .groupBy(rateRequests.quoteId);
  const ratesOf = new Map(
    rates.map((r) => [r.quoteId, { replied: Number(r.replied), asked: Number(r.asked) }]),
  );

  return rows.map(({ requestMessageId, customerId, chargeableWeightKg, ...r }) => {
    const thread = requestMessageId ? threadOf.get(requestMessageId) : undefined;
    const reply =
      thread && r.sentAt
        ? inThreads.find(
            (m) =>
              m.threadId === thread &&
              m.receivedAt !== null &&
              m.receivedAt > r.sentAt! &&
              (customerId === null || m.organizationId === customerId),
          )
        : undefined;
    return {
      ...r,
      customerId,
      chargeableWeightKg: chargeableWeightKg === null ? null : Number(chargeableWeightKg),
      followupDrafted: followupDrafted.has(r.id),
      customerAsked: customerAskedFrom(asks.filter((x) => x.quoteId === r.id)),
      pendingApprovalId:
        approvalOf.get(r.id) ?? asks.find((x) => x.quoteId === r.id && x.status === 'pending')?.id ?? null,
      customerReply: reply ? { at: reply.receivedAt!, summary: reply.summary } : null,
      partnerRates: ratesOf.get(r.id) ?? null,
    };
  });
}

export interface PeriodFigures {
  /** Quotes decided in the period: won, lost or expired, with their first-reply time. */
  decided: Array<{ status: 'won' | 'lost' | 'expired'; firstReplySeconds: number | null }>;
  /** Reasons of the quotes lost in the period. */
  lostReasons: Array<string | null>;
}

/** The decided quotes and lost reasons of a period (win rate, by reply speed, the Lost card). */
export async function periodFigures(scope: TenantDb, period: Period): Promise<PeriodFigures> {
  const rows = await unwrap(scope)
    .select({
      status: quotes.status,
      firstReplySeconds: quotes.firstReplySeconds,
      reason: quotes.outcomeReason,
    })
    .from(quotes)
    .where(
      tenantWhere(scope, quotes.tenantId, inArray(quotes.status, DECIDED), within(quotes.outcomeAt, period)),
    );
  return {
    decided: rows.map((r) => ({
      status: r.status as 'won' | 'lost' | 'expired',
      firstReplySeconds: r.firstReplySeconds,
    })),
    lostReasons: rows.filter((r) => r.status === 'lost').map((r) => r.reason),
  };
}

/**
 * The Quotes list's views (design/screens/Quotes): every quote; the open ones by pipeline stage (waiting
 * for approval is the Drafted column); the period's won and lost; expired or cancelled.
 */
export type QuoteView = 'all' | 'waiting' | 'sent' | 'followed_up' | 'won' | 'lost' | 'expired';

export type ModeFamily = 'sea' | 'air' | 'road';
const FAMILY_MODES: Record<ModeFamily, Mode[]> = {
  sea: ['sea_fcl', 'sea_lcl'],
  air: ['air'],
  road: ['road'],
};

/** What every view of the list narrows by. */
export interface QuoteFilter {
  mode?: ModeFamily;
  customerId?: string;
  /** Quote number, customer, or a place on the route. */
  search?: string;
}

const OPEN_VIEW: Partial<Record<QuoteView, PipelineColumn>> = {
  waiting: 'drafted',
  sent: 'sent',
  followed_up: 'followed_up',
};

/** The filter's conditions; each query adds them to its own `tenantWhere`. */
function filterConditions(filter: QuoteFilter): Array<SQL | undefined> {
  const term = filter.search?.trim();
  const like = term ? `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  return [
    filter.mode ? inArray(quotes.mode, FAMILY_MODES[filter.mode]) : undefined,
    filter.customerId ? eq(quotes.customerId, filter.customerId) : undefined,
    like
      ? or(
          ilike(quotes.number, like),
          ilike(organizations.name, like),
          ilike(quotes.originName, like),
          ilike(quotes.destinationName, like),
        )
      : undefined,
  ];
}

const customerJoin = and(
  eq(organizations.id, quotes.customerId),
  eq(organizations.tenantId, quotes.tenantId),
);

/**
 * The open quotes under a filter, with their cards' signals, newest move first. A page that shows several
 * views loads them once and passes them to `listQuotes` and `viewCounts` (`open`).
 */
export async function openCards(scope: TenantDb, filter: QuoteFilter): Promise<PipelineCard[]> {
  const rows = await unwrap(scope)
    .select(cardColumns)
    .from(quotes)
    .leftJoin(organizations, customerJoin)
    .where(tenantWhere(scope, quotes.tenantId, ...filterConditions(filter), inArray(quotes.status, OPEN)))
    .orderBy(desc(sql`coalesce(${quotes.sentAt}, ${quotes.createdAt})`));
  return withSignals(scope, rows as CardRow[]);
}

const decided = (view: QuoteView, period: Period): SQL | undefined =>
  view === 'won' || view === 'lost'
    ? and(eq(quotes.status, view), within(quotes.outcomeAt, period))
    : view === 'expired'
      ? inArray(quotes.status, ['expired', 'cancelled'])
      : undefined;

export interface QuotePage {
  rows: PipelineCard[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}

/** One page of a view, under the filter. Won and lost are the period's, latest outcome first. */
export async function listQuotes(
  scope: TenantDb,
  input: {
    view: QuoteView;
    period: Period;
    filter: QuoteFilter;
    page: number;
    pageSize: number;
    /** The open quotes under the same filter, when the caller already has them. */
    open?: PipelineCard[];
  },
): Promise<QuotePage> {
  const { pageSize } = input;
  const clamp = (total: number) => {
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    return { pageCount, page: Math.min(Math.max(1, input.page), pageCount) };
  };
  const column = OPEN_VIEW[input.view];
  if (column) {
    const cards = (input.open ?? (await openCards(scope, input.filter))).filter(
      (c) => pipelineColumn(c) === column,
    );
    const { page, pageCount } = clamp(cards.length);
    return {
      rows: cards.slice((page - 1) * pageSize, page * pageSize),
      total: cards.length,
      page,
      pageCount,
      pageSize,
    };
  }
  const db = unwrap(scope);
  const where = tenantWhere(
    scope,
    quotes.tenantId,
    ...filterConditions(input.filter),
    decided(input.view, input.period),
  );
  const [counted] = await db
    .select({ n: count() })
    .from(quotes)
    .leftJoin(organizations, customerJoin)
    .where(where);
  const total = counted?.n ?? 0;
  const { page, pageCount } = clamp(total);
  const byOutcome = input.view === 'won' || input.view === 'lost';
  const rows = await db
    .select(cardColumns)
    .from(quotes)
    .leftJoin(organizations, customerJoin)
    .where(where)
    .orderBy(byOutcome ? desc(quotes.outcomeAt) : desc(quotes.createdAt), desc(quotes.number))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { rows: await withSignals(scope, rows as CardRow[]), total, page, pageCount, pageSize };
}

/** Each view's count under the filter: the total of the list its tab opens. */
export async function viewCounts(
  scope: TenantDb,
  input: { period: Period; filter: QuoteFilter; open?: PipelineCard[] },
): Promise<Record<QuoteView, number>> {
  const n = (condition: SQL | undefined) => sql<number>`count(*) filter (where ${condition})::int`;
  const [cards, [row]] = await Promise.all([
    input.open ?? openCards(scope, input.filter),
    unwrap(scope)
      .select({
        all: count(),
        won: n(decided('won', input.period)),
        lost: n(decided('lost', input.period)),
        expired: n(decided('expired', input.period)),
      })
      .from(quotes)
      .leftJoin(organizations, customerJoin)
      .where(tenantWhere(scope, quotes.tenantId, ...filterConditions(input.filter))),
  ]);
  const columns = cards.map((c) => pipelineColumn(c));
  const inColumn = (c: PipelineColumn) => columns.filter((x) => x === c).length;
  return {
    all: row?.all ?? 0,
    waiting: inColumn('drafted'),
    sent: inColumn('sent'),
    followed_up: inColumn('followed_up'),
    won: Number(row?.won ?? 0),
    lost: Number(row?.lost ?? 0),
    expired: Number(row?.expired ?? 0),
  };
}

/** Customers with at least one quote, by name, for the list's customer filter. */
export async function customerOptions(scope: TenantDb): Promise<Array<{ id: string; name: string }>> {
  return unwrap(scope)
    .selectDistinct({ id: organizations.id, name: organizations.name })
    .from(quotes)
    .innerJoin(organizations, customerJoin)
    .where(tenantWhere(scope, quotes.tenantId))
    .orderBy(organizations.name);
}
