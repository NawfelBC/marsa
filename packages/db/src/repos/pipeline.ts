import { customerAskedFrom } from '@marsa/core/pipeline';
import type { Mode, QuoteStatus } from '@marsa/core/enums';
import type { Period } from '@marsa/core/metrics';
import type { PipelineQuote } from '@marsa/core/pipeline';
import { and, count, desc, eq, gte, ilike, inArray, isNotNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, messages, organizations, quotes, rateRequestRecipients, rateRequests } from '../schema';

// The Quotes pipeline (02 §2.9): the open quotes with what their cards need (a drafted follow-up, the
// customer's reply, partner rates in), the won and lost of a period, and the figures behind the stat
// cards. Column and wording rules are in core `pipeline`.

const OPEN: QuoteStatus[] = ['extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval', 'sent'];
const DECIDED: QuoteStatus[] = ['won', 'lost', 'expired'];

const within = (column: Parameters<typeof gte>[0], period: Period) =>
  and(gte(column, period.start), lt(column, period.end));

export interface PipelineCard extends PipelineQuote {
  id: string;
  number: string;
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

/** Every open quote (drafted or sent), newest first. */
export async function openQuotes(scope: TenantDb): Promise<PipelineCard[]> {
  const rows = await unwrap(scope)
    .select(cardColumns)
    .from(quotes)
    .leftJoin(
      organizations,
      and(eq(organizations.id, quotes.customerId), eq(organizations.tenantId, quotes.tenantId)),
    )
    .where(tenantWhere(scope, quotes.tenantId, inArray(quotes.status, OPEN)))
    .orderBy(desc(sql`coalesce(${quotes.sentAt}, ${quotes.createdAt})`));
  return withSignals(scope, rows as CardRow[]);
}

/** Won quotes decided in the period: the latest few and the count. */
export async function wonIn(
  scope: TenantDb,
  period: Period,
  limit: number,
): Promise<{ total: number; latest: PipelineCard[] }> {
  const db = unwrap(scope);
  const where = tenantWhere(
    scope,
    quotes.tenantId,
    eq(quotes.status, 'won'),
    within(quotes.outcomeAt, period),
  );
  const [total] = await db.select({ n: count() }).from(quotes).where(where);
  const rows = await db
    .select(cardColumns)
    .from(quotes)
    .leftJoin(
      organizations,
      and(eq(organizations.id, quotes.customerId), eq(organizations.tenantId, quotes.tenantId)),
    )
    .where(where)
    .orderBy(desc(quotes.outcomeAt), desc(quotes.number))
    .limit(limit);
  return { total: total?.n ?? 0, latest: await withSignals(scope, rows as CardRow[]) };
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

export type ListFilter = 'all' | 'drafted' | 'sent' | 'won' | 'lost' | 'expired';

const FILTER: Record<ListFilter, QuoteStatus[] | null> = {
  all: null,
  drafted: ['extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval'],
  sent: ['sent'],
  won: ['won'],
  lost: ['lost'],
  expired: ['expired', 'cancelled'],
};

/** "View all": quotes by status and a search over number and customer, newest first, paged. */
export async function listQuotes(
  scope: TenantDb,
  input: { filter: ListFilter; search: string; limit: number; offset: number },
): Promise<{ total: number; rows: PipelineCard[] }> {
  const db = unwrap(scope);
  const statuses = FILTER[input.filter];
  const conditions: SQL[] = [];
  if (statuses) conditions.push(inArray(quotes.status, statuses));
  const term = input.search.trim();
  if (term) {
    const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(quotes.number, like), ilike(organizations.name, like))!);
  }
  const join = and(eq(organizations.id, quotes.customerId), eq(organizations.tenantId, quotes.tenantId));
  const where = tenantWhere(scope, quotes.tenantId, ...conditions);
  const [total] = await db.select({ n: count() }).from(quotes).leftJoin(organizations, join).where(where);
  const rows = await db
    .select(cardColumns)
    .from(quotes)
    .leftJoin(organizations, join)
    .where(where)
    .orderBy(desc(quotes.createdAt), desc(quotes.number))
    .limit(input.limit)
    .offset(input.offset);
  return { total: total?.n ?? 0, rows: await withSignals(scope, rows as CardRow[]) };
}
