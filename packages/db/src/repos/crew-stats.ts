import type { CrewRoleKey } from '@marsa/core/crew';
import { and, desc, eq, gt, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  auditLog,
  checks,
  customerInvoices,
  documentRequirements,
  documents,
  knowledgeQuestions,
  messages,
  quotes,
  rateRequestRecipients,
  rateRequests,
  rateResponses,
  shipmentFinancials,
  shipments,
  tenders,
} from '../schema';

// The Crew page's card figures (02 §2.10 table), one query each, all tenant-scoped. The figures other
// screens already show (documents and invoices checked, follow-ups, chats, approved without edits) come
// from their own repos; these are the rest.

const n = (v: unknown) => Number(v ?? 0);

/** Tasks of one kind since a time ("Today 23 quotes drafted", "9 chases drafted"): the audit's count. */
export async function actionCount(scope: TenantDb, action: string, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(
      tenantWhere(scope, auditLog.tenantId, eq(auditLog.action, action), gte(auditLog.createdAt, since)),
    );
  return n(row?.n);
}

/**
 * Operations Coordinator: emails linked to a shipment since a time, and its accuracy over a window
 * (1 − emails a person relinked ÷ emails the crew linked).
 */
export async function linking(scope: TenantDb, input: { today: Date; weekAgo: Date }) {
  const [row] = await unwrap(scope)
    .select({
      today: sql<number>`count(*) filter (where ${messages.receivedAt} >= ${input.today})::int`,
      manual: sql<number>`count(*) filter (where ${messages.receivedAt} >= ${input.weekAgo} and ${messages.linkMethod} = 'manual')::int`,
      auto: sql<number>`count(*) filter (where ${messages.receivedAt} >= ${input.weekAgo} and ${messages.linkMethod} <> 'manual')::int`,
    })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.direction, 'inbound'),
        eq(messages.source, 'live'),
        isNotNull(messages.shipmentId),
        gte(messages.receivedAt, input.weekAgo < input.today ? input.weekAgo : input.today),
      ),
    );
  const auto = n(row?.auto);
  return {
    linkedToday: n(row?.today),
    accuracyPercent: auto > 0 ? Math.round((1 - n(row?.manual) / auto) * 1000) / 10 : null,
  };
}

/** Shipment Controller: documents that arrived after a chase since a time ("documents recovered"). */
export async function documentsRecovered(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(documentRequirements)
    .innerJoin(
      documents,
      and(
        eq(documents.id, documentRequirements.documentId),
        eq(documents.tenantId, documentRequirements.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        documentRequirements.tenantId,
        inArray(documentRequirements.status, ['received', 'verified']),
        gt(documentRequirements.chaseCount, 0),
        gte(documents.createdAt, since),
      ),
    );
  return n(row?.n);
}

/** Procurement Officer: open requests and the partners asked, and the median reply since a time. */
export async function partnerRequests(scope: TenantDb, since: Date) {
  const [open] = await unwrap(scope)
    .select({
      requests: sql<number>`count(distinct ${rateRequests.id})::int`,
      partners: sql<number>`count(${rateRequestRecipients.id})::int`,
    })
    .from(rateRequests)
    .leftJoin(
      rateRequestRecipients,
      and(
        eq(rateRequestRecipients.rateRequestId, rateRequests.id),
        eq(rateRequestRecipients.tenantId, rateRequests.tenantId),
      ),
    )
    .where(
      tenantWhere(scope, rateRequests.tenantId, inArray(rateRequests.status, ['sent', 'partially_answered'])),
    );
  // A reply's time runs from when the request went out: its sending approval, else its creation.
  const [median] = await unwrap(scope)
    .select({
      minutes: sql<
        number | null
      >`percentile_cont(0.5) within group (order by extract(epoch from (${rateResponses.createdAt} - coalesce(
        (select max(a.executed_at) from approvals a where a.tenant_id = ${rateRequests.tenantId} and a.subject_id = ${rateRequests.id} and a.kind = 'send_rate_requests' and a.status = 'executed'),
        ${rateRequests.createdAt}))) / 60)`,
    })
    .from(rateResponses)
    .innerJoin(
      rateRequests,
      and(
        eq(rateRequests.id, rateResponses.rateRequestId),
        eq(rateRequests.tenantId, rateResponses.tenantId),
      ),
    )
    .where(tenantWhere(scope, rateResponses.tenantId, gte(rateResponses.createdAt, since)));
  return {
    openRequests: n(open?.requests),
    partnersAsked: n(open?.partners),
    medianReplyMinutes:
      median?.minutes === null || median?.minutes === undefined ? null : Math.round(Number(median.minutes)),
  };
}

/** Sales Coordinator: quotes won since a time after at least one follow-up. */
export async function wonAfterFollowup(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        eq(quotes.status, 'won'),
        gt(quotes.followupCount, 0),
        gte(quotes.outcomeAt, since),
      ),
    );
  return n(row?.n);
}

/** Cost Controller: unbilled costs found and shipments looked at since a time. */
export async function moneyFound(scope: TenantDb, since: Date) {
  const [found] = await unwrap(scope)
    .select({ minor: sql<number>`coalesce(sum((${checks.details} ->> 'amountMinor')::bigint), 0)::bigint` })
    .from(checks)
    .where(
      tenantWhere(scope, checks.tenantId, eq(checks.kind, 'unbilled_cost'), gte(checks.createdAt, since)),
    );
  const [scanned] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(shipmentFinancials)
    .where(tenantWhere(scope, shipmentFinancials.tenantId, gte(shipmentFinancials.computedAt, since)));
  return { unbilledMinor: n(found?.minor), shipmentsScanned: n(scanned?.n) };
}

/**
 * The Cost Controller's teaser while not hired: rebillable costs the Accounts Payable Officer found not
 * in the quote, since a time ("Already spotted AED 600 this week through your invoices").
 */
export async function unbilledHints(scope: TenantDb, since: Date): Promise<number> {
  const rows = await unwrap(scope)
    .select({ details: checks.details })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.kind, 'invoice_vs_expected_cost'),
        gte(checks.createdAt, since),
      ),
    );
  return rows.reduce((sum, r) => {
    const unbilled = Array.isArray(r.details.unbilled)
      ? (r.details.unbilled as Array<{ amountMinor?: number }>)
      : [];
    return sum + unbilled.reduce((s, u) => s + (typeof u.amountMinor === 'number' ? u.amountMinor : 0), 0);
  }, 0);
}

/** Credit Controller: what is owed on invoices reminded, and what was paid after a reminder, since a time. */
export async function collections(scope: TenantDb, since: Date) {
  const [row] = await unwrap(scope)
    .select({
      followedUp: sql<number>`coalesce(sum(${customerInvoices.balanceMinor}) filter (where ${customerInvoices.balanceMinor} > 0), 0)::bigint`,
      collected: sql<number>`coalesce(sum(${customerInvoices.totalMinor}) filter (where ${customerInvoices.status} = 'paid' and ${customerInvoices.updatedAt} >= ${since}), 0)::bigint`,
    })
    .from(customerInvoices)
    .where(tenantWhere(scope, customerInvoices.tenantId, gt(customerInvoices.reminderCount, 0)));
  return { followedUpMinor: n(row?.followedUp), collectedMinor: n(row?.collected) };
}

/** Tender Analyst: tenders still open, and lanes priced in tenders since a time. */
export async function tenderWork(scope: TenantDb, since: Date) {
  const [row] = await unwrap(scope)
    .select({
      open: sql<number>`count(*) filter (where ${tenders.status} not in ('completed', 'failed'))::int`,
      priced: sql<number>`coalesce(sum(${tenders.pricedCount}) filter (where ${tenders.createdAt} >= ${since}), 0)::int`,
    })
    .from(tenders)
    .where(tenantWhere(scope, tenders.tenantId));
  return { openTenders: n(row?.open), lanesPriced: n(row?.priced) };
}

/** Knowledge Officer: questions answered since a time and the share it did not know. */
export async function knowledgeWork(scope: TenantDb, since: Date) {
  const [row] = await unwrap(scope)
    .select({
      answered: sql<number>`count(*) filter (where ${knowledgeQuestions.grounded})::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(knowledgeQuestions)
    .where(tenantWhere(scope, knowledgeQuestions.tenantId, gte(knowledgeQuestions.createdAt, since)));
  const total = n(row?.total);
  return {
    answered: n(row?.answered),
    didntKnowPercent: total > 0 ? Math.round(((total - n(row?.answered)) / total) * 100) : null,
  };
}

/**
 * The Pricing Officer's month (02 §2.10 overview): requests handed to a person by reason, and the median
 * time from the request's arrival to the drafted quote.
 */
export async function pricingMonth(scope: TenantDb, period: { start: Date; end: Date }) {
  const handovers = await unwrap(scope)
    .select({ reason: quotes.handedToPersonReason, count: sql<number>`count(*)::int` })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        isNotNull(quotes.handedToPersonReason),
        gte(quotes.requestReceivedAt, period.start),
        sql`${quotes.requestReceivedAt} < ${period.end}`,
      ),
    )
    .groupBy(quotes.handedToPersonReason);
  const [median] = await unwrap(scope)
    .select({
      seconds: sql<
        number | null
      >`percentile_cont(0.5) within group (order by extract(epoch from (${approvals.createdAt} - ${quotes.requestReceivedAt})))`,
    })
    .from(approvals)
    .innerJoin(quotes, and(eq(quotes.id, approvals.subjectId), eq(quotes.tenantId, approvals.tenantId)))
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_quote'),
        eq(approvals.crewRoleKey, 'pricing_officer'),
        isNotNull(quotes.requestReceivedAt),
        gte(approvals.createdAt, period.start),
        sql`${approvals.createdAt} < ${period.end}`,
      ),
    );
  return {
    handovers: handovers.map((h) => ({ reason: h.reason ?? '', count: n(h.count) })),
    medianDraftSeconds:
      median?.seconds === null || median?.seconds === undefined ? null : Math.round(Number(median.seconds)),
  };
}

/** The kinds of work in a crew member's activity (the Activity tab's filter), most frequent first. */
export async function roleActions(scope: TenantDb, roleKey: CrewRoleKey) {
  const rows = await unwrap(scope)
    .select({ action: auditLog.action, n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorRoleKey, roleKey),
        ne(auditLog.action, 'approval.created'),
      ),
    )
    .groupBy(auditLog.action)
    .orderBy(sql`count(*) desc`)
    .limit(12);
  return rows.map((r) => ({ action: r.action, count: n(r.n) }));
}

/** A crew member's activity (the crew member page's Activity tab): its audit entries, newest first. */
export async function roleActivity(
  scope: TenantDb,
  input: { roleKey: CrewRoleKey; limit: number; before?: { createdAt: Date; id: string }; action?: string },
) {
  return unwrap(scope)
    .select({
      id: auditLog.id,
      action: auditLog.action,
      summary: auditLog.summary,
      subjectType: auditLog.subjectType,
      subjectId: auditLog.subjectId,
      aiCallId: auditLog.aiCallId,
      createdAt: auditLog.createdAt,
      shipmentRef: shipments.ref,
    })
    .from(auditLog)
    .leftJoin(
      shipments,
      and(
        eq(auditLog.subjectType, 'shipment'),
        sql`${shipments.id}::text = ${auditLog.subjectId}`,
        eq(shipments.tenantId, auditLog.tenantId),
      ),
    )
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorRoleKey, input.roleKey),
        ne(auditLog.action, 'approval.created'),
        input.action ? eq(auditLog.action, input.action) : undefined,
        input.before
          ? // Dates in JavaScript stop at milliseconds; the column has microseconds.
            sql`(date_trunc('milliseconds', ${auditLog.createdAt}), ${auditLog.id}) < (${input.before.createdAt}, ${input.before.id})`
          : undefined,
      ),
    )
    .orderBy(sql`date_trunc('milliseconds', ${auditLog.createdAt}) desc`, desc(auditLog.id))
    .limit(input.limit);
}

/** How many crew-made approvals are waiting per role (a "Needs attention" hint is on Mission Control). */
export async function pendingByRole(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({ role: approvals.crewRoleKey, n: sql<number>`count(*)::int` })
    .from(approvals)
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.status, 'pending')))
    .groupBy(approvals.crewRoleKey);
  return new Map(rows.map((r) => [r.role, n(r.n)]));
}
