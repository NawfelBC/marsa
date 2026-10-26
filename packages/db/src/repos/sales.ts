import type { Mode } from '@marsa/core/enums';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  checkinSuggestions,
  contacts,
  customerInvoices,
  messages,
  organizations,
  quotes,
  shipments,
} from '../schema';

// The Sales Coordinator's data (02 §3.8): sent quotes with what the follow-up rules need, expiry, the
// quote a customer's reply answers, outcomes proposed for a person to confirm, the shipment history of
// customers, and the check-in suggestions of customers gone quiet.

export interface FollowupCandidate {
  id: string;
  number: string;
  customerId: string | null;
  customerName: string | null;
  preferredLanguage: string | null;
  contactName: string | null;
  contactEmail: string | null;
  mode: Mode | null;
  originName: string | null;
  destinationName: string | null;
  options: Array<Record<string, unknown>>;
  sentAt: Date | null;
  validUntil: string | null;
  followupCount: number;
  lastFollowupAt: Date | null;
  followupSnoozedUntil: Date | null;
  requestMessageId: string | null;
  requestSubject: string | null;
  mailboxId: string | null;
  /** The customer's latest message in the quote's thread (auto-replies excluded). */
  lastInboundAt: Date | null;
  superseded: boolean;
  openFollowup: boolean;
}

/** Every sent quote with what the follow-up rules look at (02 §3.8 step 1). */
export async function followupCandidates(scope: TenantDb): Promise<FollowupCandidate[]> {
  const db = unwrap(scope);
  const request = alias(messages, 'request');
  const rows = await db
    .select({
      id: quotes.id,
      number: quotes.number,
      customerId: quotes.customerId,
      customerName: organizations.name,
      preferredLanguage: organizations.preferredLanguage,
      contactName: contacts.name,
      contactEmail: contacts.email,
      mode: quotes.mode,
      originName: quotes.originName,
      destinationName: quotes.destinationName,
      options: quotes.options,
      sentAt: quotes.sentAt,
      validUntil: quotes.validUntil,
      followupCount: quotes.followupCount,
      lastFollowupAt: quotes.lastFollowupAt,
      followupSnoozedUntil: quotes.followupSnoozedUntil,
      requestMessageId: quotes.requestMessageId,
      requestSubject: request.subject,
      mailboxId: request.mailboxId,
      requestFrom: request.fromAddress,
      requestChannel: request.channel,
      lastInboundAt: sql<Date | null>`(
        select max(r.received_at) from messages r
        where r.tenant_id = ${quotes.tenantId}
          and r.direction = 'inbound'
          and r.thread_id = ${request.threadId}
          and r.id <> ${request.id}
          and coalesce(r.ignored_reason, '') <> 'auto_reply'
      )`,
      superseded: sql<boolean>`exists (
        select 1 from quotes c where c.tenant_id = ${quotes.tenantId} and c.parent_quote_id = ${quotes.id}
      )`,
      // This step's follow-up exists in any state: waiting, rejected (staff said no to this one),
      // copied or failed (the count did not move). Only an executed one moves to the next step.
      openFollowup: sql<boolean>`exists (
        select 1 from ${approvals}
        where ${approvals.tenantId} = ${quotes.tenantId} and ${approvals.kind} = 'send_followup'
          and ${approvals.idempotencyKey} = 'send_followup:' || ${quotes.id} || ':' || (${quotes.followupCount} + 1)
      )`,
    })
    .from(quotes)
    .leftJoin(
      organizations,
      and(eq(organizations.id, quotes.customerId), eq(organizations.tenantId, quotes.tenantId)),
    )
    .leftJoin(contacts, and(eq(contacts.id, quotes.contactId), eq(contacts.tenantId, quotes.tenantId)))
    .leftJoin(request, and(eq(request.id, quotes.requestMessageId), eq(request.tenantId, quotes.tenantId)))
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.status, 'sent')));
  return rows.map(({ requestFrom, requestChannel, lastInboundAt, ...r }) => ({
    ...r,
    // Without a contact row the request's sender is the one to follow up with, when it came by email
    // (a WhatsApp request's sender is a phone number: no email follow-up, B69).
    contactEmail: r.contactEmail ?? (requestChannel === 'email' ? requestFrom : null),
    // A follow-up replies in the request's email thread; never to a WhatsApp message.
    requestMessageId: requestChannel === 'email' ? r.requestMessageId : null,
    lastInboundAt: lastInboundAt === null ? null : new Date(lastInboundAt),
  }));
}

/**
 * Sent quotes past their validity expire (02 §3.8 step 4); follow-ups still waiting for them are
 * withdrawn. Returns the numbers expired.
 */
export async function expireSentQuotes(scope: TenantDb, today: string, now: Date): Promise<string[]> {
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(quotes)
      .set({ status: 'expired', outcomeAt: now, updatedAt: now })
      .where(tenantWhere(tx, quotes.tenantId, eq(quotes.status, 'sent'), lt(quotes.validUntil, today)))
      .returning({ id: quotes.id, number: quotes.number });
    if (rows.length) {
      await unwrap(tx)
        .update(approvals)
        .set({ status: 'cancelled', decisionNote: 'The quote expired', updatedAt: now })
        .where(
          tenantWhere(
            tx,
            approvals.tenantId,
            eq(approvals.kind, 'send_followup'),
            eq(approvals.status, 'pending'),
            eq(approvals.subjectType, 'quote'),
            inArray(
              approvals.subjectId,
              rows.map((r) => r.id),
            ),
          ),
        );
    }
    return rows.map((r) => r.number);
  });
}

/**
 * The quote a customer's message answers: one in the same thread as its request, else one whose number
 * the message names, of the same customer; sent, expired or with an outcome to confirm, newest first.
 */
export async function quoteForReply(
  scope: TenantDb,
  input: {
    threadId: string | null;
    organizationId: string | null;
    numbers: string[];
    /**
     * A WhatsApp answer has no thread (02 §3.8 edge case): the organisation's one quote sent since this
     * instant (two or more is unclear, so none).
     */
    recentSince?: Date;
  },
) {
  const request = alias(messages, 'request');
  const byThread = input.threadId ? eq(request.threadId, input.threadId) : undefined;
  const byNumber = input.numbers.length ? inArray(quotes.number, input.numbers) : undefined;
  let byRecent: SQL | undefined;
  if (!byThread && !byNumber && input.recentSince && input.organizationId) {
    const recent = await unwrap(scope)
      .select({ id: quotes.id })
      .from(quotes)
      .where(
        tenantWhere(
          scope,
          quotes.tenantId,
          eq(quotes.status, 'sent'),
          eq(quotes.customerId, input.organizationId),
          gte(quotes.sentAt, input.recentSince),
        ),
      )
      .limit(2);
    if (recent.length === 1) byRecent = eq(quotes.id, recent[0]!.id);
  }
  if (!byThread && !byNumber && !byRecent) return null;
  const [row] = await unwrap(scope)
    .select({
      id: quotes.id,
      number: quotes.number,
      status: quotes.status,
      customerId: quotes.customerId,
      options: quotes.options,
      validUntil: quotes.validUntil,
      shipmentId: quotes.shipmentId,
      mode: quotes.mode,
      direction: quotes.direction,
      originCode: quotes.originCode,
      originName: quotes.originName,
      destinationCode: quotes.destinationCode,
      destinationName: quotes.destinationName,
    })
    .from(quotes)
    .leftJoin(request, and(eq(request.id, quotes.requestMessageId), eq(request.tenantId, quotes.tenantId)))
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        inArray(quotes.status, ['sent', 'expired']),
        or(byThread, byNumber, byRecent),
        input.organizationId ? eq(quotes.customerId, input.organizationId) : undefined,
      ),
    )
    .orderBy(desc(quotes.sentAt))
    .limit(1);
  return row ?? null;
}

export type SuggestedOutcome = NonNullable<typeof quotes.$inferSelect.suggestedOutcome>;

/** An outcome to confirm (or null when decided): shown on the quote page (02 §3.8 replies). */
export async function setSuggestedOutcome(
  scope: TenantDb,
  quoteId: string,
  value: SuggestedOutcome | null,
  now: Date,
): Promise<void> {
  await unwrap(scope)
    .update(quotes)
    .set({ suggestedOutcome: value, updatedAt: now })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, quoteId)));
}

/** "We'll come back next week": follow-ups wait until then (02 §3.8 edge cases). */
export async function snoozeFollowups(scope: TenantDb, quoteId: string, until: Date, now: Date) {
  await unwrap(scope)
    .update(quotes)
    .set({ followupSnoozedUntil: until, updatedAt: now })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, quoteId)));
}

/** The customer answered: a follow-up still waiting is no longer needed. Returns how many were withdrawn. */
export async function cancelPendingFollowups(scope: TenantDb, quoteId: string, note: string, now: Date) {
  const rows = await unwrap(scope)
    .update(approvals)
    .set({ status: 'cancelled', decisionNote: note, updatedAt: now })
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_followup'),
        eq(approvals.status, 'pending'),
        eq(approvals.subjectType, 'quote'),
        eq(approvals.subjectId, quoteId),
      ),
    )
    .returning({ id: approvals.id });
  return rows.length;
}

/** Customers' shipments since a date (booked, else created), with what "usually ships" needs. */
export async function customerShipments(scope: TenantDb, since: Date) {
  const at = sql<Date>`coalesce(${shipments.bookedAt}, ${shipments.createdAt})`;
  const rows = await unwrap(scope)
    .select({
      organizationId: shipments.customerId,
      name: organizations.name,
      preferredLanguage: organizations.preferredLanguage,
      at,
      mode: shipments.mode,
      containers: sql<number>`jsonb_array_length(${shipments.containers})`,
      originName: shipments.originName,
      destinationName: shipments.destinationName,
    })
    .from(shipments)
    .innerJoin(
      organizations,
      and(eq(organizations.id, shipments.customerId), eq(organizations.tenantId, shipments.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        isNotNull(shipments.customerId),
        isNull(organizations.archivedAt),
        sql`${at} >= ${since}`,
        sql`${shipments.stage} <> 'cancelled'`,
      ),
    );
  return rows.map((r) => ({
    ...r,
    organizationId: r.organizationId!,
    at: new Date(r.at),
    containers: Number(r.containers),
  }));
}

/** Invoiced revenue per customer since a date in one currency (minor units), for "top 20% by revenue". */
export async function revenueByCustomer(
  scope: TenantDb,
  since: string,
  currency: string,
): Promise<Map<string, number>> {
  const rows = await unwrap(scope)
    .select({
      customerId: customerInvoices.customerId,
      total: sql<number>`sum(${customerInvoices.totalMinor})::bigint`,
    })
    .from(customerInvoices)
    .where(
      tenantWhere(
        scope,
        customerInvoices.tenantId,
        sql`${customerInvoices.issueDate} >= ${since}`,
        sql`${customerInvoices.status} <> 'written_off'`,
        // One currency, so amounts compare (Gulf customers are invoiced in the tenant's currency).
        eq(customerInvoices.currency, currency),
      ),
    )
    .groupBy(customerInvoices.customerId);
  return new Map(rows.map((r) => [r.customerId, Number(r.total)]));
}

/** The latest check-in suggestion per customer (for the 30-day rule and the seasonal snooze). */
export async function latestCheckins(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({
      organizationId: checkinSuggestions.organizationId,
      createdAt: checkinSuggestions.createdAt,
      snoozedUntil: checkinSuggestions.snoozedUntil,
      status: checkinSuggestions.status,
    })
    .from(checkinSuggestions)
    .where(tenantWhere(scope, checkinSuggestions.tenantId))
    .orderBy(desc(checkinSuggestions.createdAt));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.organizationId)) latest.set(r.organizationId, r);
  return latest;
}

export interface CheckinInput {
  organizationId: string;
  perMonth: number;
  usually: string;
  usualLane: string | null;
  lastShipmentAt: Date;
  daysSinceLast: number;
  lostVolume: 'high' | 'medium' | 'low';
  draft: { subject: string | null; body: string; language: 'en' | 'ar'; to: string | null };
  now: Date;
}

/** A new suggestion; one open per customer (a second scan in the week adds nothing). */
export async function createCheckin(scope: TenantDb, input: CheckinInput): Promise<string | null> {
  const { now, ...values } = input;
  const [row] = await unwrap(scope)
    .insert(checkinSuggestions)
    .values({ ...values, tenantId: scope.tenantId, createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .returning({ id: checkinSuggestions.id });
  return row?.id ?? null;
}

/** The open suggestions with the customer's name, biggest lost volume first (Quotes "Customers gone quiet"). */
export async function openCheckins(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({ checkin: checkinSuggestions, name: organizations.name })
    .from(checkinSuggestions)
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, checkinSuggestions.organizationId),
        eq(organizations.tenantId, checkinSuggestions.tenantId),
      ),
    )
    .where(tenantWhere(scope, checkinSuggestions.tenantId, eq(checkinSuggestions.status, 'suggested')))
    .orderBy(desc(checkinSuggestions.perMonth));
  return rows.map((r) => ({ ...r.checkin, name: r.name }));
}

export async function getCheckin(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(checkinSuggestions)
    .where(tenantWhere(scope, checkinSuggestions.tenantId, eq(checkinSuggestions.id, id)));
  return row ?? null;
}

/** "Review check-in" made its approval; or the suggestion is dismissed (seasonal: snoozed 60 days). */
export async function closeCheckin(
  scope: TenantDb,
  id: string,
  input: {
    status: 'reviewed' | 'dismissed';
    approvalId?: string | null;
    snoozedUntil?: Date | null;
    now: Date;
  },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(checkinSuggestions)
    .set({
      status: input.status,
      approvalId: input.approvalId ?? null,
      snoozedUntil: input.snoozedUntil ?? null,
      updatedAt: input.now,
    })
    .where(
      tenantWhere(
        scope,
        checkinSuggestions.tenantId,
        eq(checkinSuggestions.id, id),
        eq(checkinSuggestions.status, 'suggested'),
      ),
    )
    .returning({ id: checkinSuggestions.id });
  return rows.length > 0;
}

/** Follow-ups drafted (and sent) per day: the crew card's "Follow-ups today" (02 §2.10). */
export async function followupsDrafted(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_followup'),
        gte(approvals.createdAt, since),
      ),
    );
  return row?.n ?? 0;
}
