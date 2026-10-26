import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { nextSequenceValue } from '../sequences';
import { approvals, organizations, rateRequestRecipients, rateRequests, rateResponses } from '../schema';

// The Procurement Officer's requests to partners (02 §3.7): one request per lane with its recipients, the
// parsed replies, and the partners' history that ranks them next time. The reference `RR-<n>` travels in
// the subject so replies find their request (D28).

const RR_SEQUENCE_START = 1001;

export async function createRateRequest(
  scope: TenantDb,
  input: {
    quoteId: string | null;
    lane: Record<string, unknown>;
    cargo: Record<string, unknown>;
    deadlineAt: Date;
    partnerIds: string[];
    now: Date;
  },
): Promise<{ id: string; ref: string }> {
  const ref = `RR-${await nextSequenceValue(scope, 'rate_request', RR_SEQUENCE_START)}`;
  const [row] = await unwrap(scope)
    .insert(rateRequests)
    .values({
      tenantId: scope.tenantId,
      ref,
      quoteId: input.quoteId,
      lane: input.lane,
      cargo: input.cargo,
      deadlineAt: input.deadlineAt,
      status: 'drafted',
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning({ id: rateRequests.id });
  if (input.partnerIds.length) {
    await unwrap(scope)
      .insert(rateRequestRecipients)
      .values(
        input.partnerIds.map((partnerId) => ({
          tenantId: scope.tenantId,
          rateRequestId: row!.id,
          partnerId,
        })),
      );
  }
  return { id: row!.id, ref };
}

/** The open request for a quote (one at a time). */
export async function requestForQuote(scope: TenantDb, quoteId: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(rateRequests)
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.quoteId, quoteId)))
    .orderBy(desc(rateRequests.createdAt))
    .limit(1);
  return row ?? null;
}

/** A request by its reference ("RR-1042"), with its recipients. */
export async function requestByRef(scope: TenantDb, ref: string) {
  const [request] = await unwrap(scope)
    .select()
    .from(rateRequests)
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.ref, ref.toUpperCase())))
    .limit(1);
  if (!request) return null;
  const recipients = await unwrap(scope)
    .select({
      partnerId: rateRequestRecipients.partnerId,
      status: rateRequestRecipients.status,
      chasedAt: rateRequestRecipients.chasedAt,
      name: organizations.name,
      emails: organizations.emails,
      emailDomains: organizations.emailDomains,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(rateRequestRecipients)
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, rateRequestRecipients.partnerId),
        eq(organizations.tenantId, rateRequestRecipients.tenantId),
      ),
    )
    .where(
      tenantWhere(scope, rateRequestRecipients.tenantId, eq(rateRequestRecipients.rateRequestId, request.id)),
    )
    .orderBy(asc(organizations.name));
  return { ...request, recipients };
}

/**
 * A partner's parsed reply: stored (the latest wins, history kept, 02 §3.7 edge cases), the recipient
 * marked replied or declined, and the request partly or fully answered.
 */
export async function recordResponse(
  scope: TenantDb,
  input: {
    rateRequestId: string;
    partnerId: string;
    messageId: string | null;
    declined: boolean;
    priceLines: Array<Record<string, unknown>>;
    totalMinor: number | null;
    currency: string | null;
    validUntil: string | null;
    transitDays: number | null;
    conditions: string | null;
    confidence: number | null;
    now: Date;
  },
): Promise<{ responseId: string | null; replied: number; recipients: number }> {
  let responseId: string | null = null;
  // The same message read twice (a retried job) is stored once.
  const [already] = input.messageId
    ? await unwrap(scope)
        .select({ id: rateResponses.id })
        .from(rateResponses)
        .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.messageId, input.messageId)))
        .limit(1)
    : [];
  if (already) responseId = already.id;
  else if (!input.declined) {
    const [row] = await unwrap(scope)
      .insert(rateResponses)
      .values({
        tenantId: scope.tenantId,
        rateRequestId: input.rateRequestId,
        partnerId: input.partnerId,
        messageId: input.messageId,
        priceLines: input.priceLines,
        totalMinor: input.totalMinor,
        currency: input.currency,
        validUntil: input.validUntil,
        transitDays: input.transitDays,
        conditions: input.conditions,
        confidence: input.confidence,
        createdAt: input.now,
      })
      .returning({ id: rateResponses.id });
    responseId = row!.id;
  }
  await unwrap(scope)
    .update(rateRequestRecipients)
    .set({ status: input.declined ? 'declined' : 'replied' })
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, input.rateRequestId),
        eq(rateRequestRecipients.partnerId, input.partnerId),
      ),
    );
  const counts = await recipientCounts(scope, input.rateRequestId);
  await unwrap(scope)
    .update(rateRequests)
    .set({ status: counts.pending === 0 ? 'answered' : 'partially_answered', updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        eq(rateRequests.id, input.rateRequestId),
        inArray(rateRequests.status, ['sent', 'partially_answered']),
      ),
    );
  return { responseId, replied: counts.replied, recipients: counts.total };
}

async function recipientCounts(scope: TenantDb, rateRequestId: string) {
  const rows = await unwrap(scope)
    .select({ status: rateRequestRecipients.status })
    .from(rateRequestRecipients)
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, rateRequestId),
      ),
    );
  return {
    total: rows.length,
    replied: rows.filter((r) => r.status === 'replied').length,
    pending: rows.filter((r) => r.status === 'pending').length,
  };
}

/** Every reply to a request, oldest first, with the partner's name. */
export async function responsesOf(scope: TenantDb, rateRequestId: string) {
  const rows = await unwrap(scope)
    .select({
      id: rateResponses.id,
      partnerId: rateResponses.partnerId,
      partnerName: organizations.name,
      priceLines: rateResponses.priceLines,
      totalMinor: rateResponses.totalMinor,
      currency: rateResponses.currency,
      validUntil: rateResponses.validUntil,
      transitDays: rateResponses.transitDays,
      isBest: rateResponses.isBest,
      createdAt: rateResponses.createdAt,
    })
    .from(rateResponses)
    .innerJoin(
      organizations,
      and(eq(organizations.id, rateResponses.partnerId), eq(organizations.tenantId, rateResponses.tenantId)),
    )
    .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.rateRequestId, rateRequestId)))
    .orderBy(asc(rateResponses.createdAt));
  return rows.map((r) => ({ ...r, totalMinor: r.totalMinor === null ? null : Number(r.totalMinor) }));
}

/** The comparison's winner (02 §3.7 step 6), marked so the screens show it. */
export async function markBest(
  scope: TenantDb,
  rateRequestId: string,
  responseId: string | null,
): Promise<void> {
  await unwrap(scope)
    .update(rateResponses)
    .set({ isBest: sql`${rateResponses.id} = ${responseId}` })
    .where(tenantWhere(scope, rateResponses.tenantId, eq(rateResponses.rateRequestId, rateRequestId)));
}

/** Partners with their history (02 §3.7 step 1): how often they answered and their share of answers. */
export async function partnerCandidates(scope: TenantDb) {
  const partners = await unwrap(scope)
    .select({
      id: organizations.id,
      name: organizations.name,
      country: organizations.country,
      tags: organizations.tags,
      emails: organizations.emails,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        eq(organizations.kind, 'partner_agent'),
        sql`${organizations.archivedAt} is null`,
      ),
    )
    .orderBy(asc(organizations.name));
  const history = await unwrap(scope)
    .select({
      partnerId: rateRequestRecipients.partnerId,
      asked: sql<number>`count(*)::int`,
      answered: sql<number>`count(*) filter (where ${rateRequestRecipients.status} = 'replied')::int`,
    })
    .from(rateRequestRecipients)
    .where(tenantWhere(scope, rateRequestRecipients.tenantId, isNotNull(rateRequestRecipients.partnerId)))
    .groupBy(rateRequestRecipients.partnerId);
  return partners.map((p) => {
    const h = history.find((x) => x.partnerId === p.id);
    return { ...p, responseRate: h && h.asked > 0 ? h.answered / h.asked : null };
  });
}

/** Requests waiting for replies whose deadline has passed (`rates.deadline_check`). */
export async function pastDeadline(scope: TenantDb, now: Date) {
  return unwrap(scope)
    .select({
      id: rateRequests.id,
      ref: rateRequests.ref,
      quoteId: rateRequests.quoteId,
      deadlineAt: rateRequests.deadlineAt,
    })
    .from(rateRequests)
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        inArray(rateRequests.status, ['sent', 'partially_answered']),
        sql`${rateRequests.deadlineAt} <= ${now}`,
      ),
    );
}

/** Moves a request's deadline (extended once when nobody answered, 02 §3.7 step 7) or closes it. */
export async function updateRequest(
  scope: TenantDb,
  id: string,
  input: { deadlineAt?: Date; status?: 'closed'; lane?: Record<string, unknown>; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(rateRequests)
    .set({
      ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.lane ? { lane: input.lane } : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, rateRequests.tenantId, eq(rateRequests.id, id)));
}

/**
 * Whether a drafted request still has its approval in play (pending, approved or sent). A request whose
 * approval was never made (a run that failed half-way) or was turned down can be drafted again.
 */
export async function hasLiveApproval(scope: TenantDb, rateRequestId: string): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.subjectType, 'rate_request'),
        eq(approvals.subjectId, rateRequestId),
        inArray(approvals.status, ['pending', 'approved', 'executing', 'executed', 'copied']),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Requests still waiting for replies before their deadline, with the partners not yet answered or chased. */
export async function awaitingReplies(scope: TenantDb, now: Date) {
  const rows = await unwrap(scope)
    .select({
      id: rateRequests.id,
      ref: rateRequests.ref,
      quoteId: rateRequests.quoteId,
      lane: rateRequests.lane,
      deadlineAt: rateRequests.deadlineAt,
      partnerId: rateRequestRecipients.partnerId,
      partnerName: organizations.name,
      emails: organizations.emails,
      preferredLanguage: organizations.preferredLanguage,
    })
    .from(rateRequests)
    .innerJoin(
      rateRequestRecipients,
      and(
        eq(rateRequestRecipients.rateRequestId, rateRequests.id),
        eq(rateRequestRecipients.tenantId, rateRequests.tenantId),
      ),
    )
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, rateRequestRecipients.partnerId),
        eq(organizations.tenantId, rateRequests.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        rateRequests.tenantId,
        inArray(rateRequests.status, ['sent', 'partially_answered']),
        sql`${rateRequests.deadlineAt} > ${now}`,
        eq(rateRequestRecipients.status, 'pending'),
        isNull(rateRequestRecipients.chasedAt),
      ),
    );
  return rows;
}

/** Partners chased once (02 §3.7 step 4): never chased again for this request. */
export async function markChased(scope: TenantDb, rateRequestId: string, partnerIds: string[], now: Date) {
  if (partnerIds.length === 0) return;
  await unwrap(scope)
    .update(rateRequestRecipients)
    .set({ chasedAt: now })
    .where(
      tenantWhere(
        scope,
        rateRequestRecipients.tenantId,
        eq(rateRequestRecipients.rateRequestId, rateRequestId),
        inArray(rateRequestRecipients.partnerId, partnerIds),
      ),
    );
}
