import type { Mode, QuoteStatus, ShipmentDirection } from '@marsa/core/enums';
import { usuallyPicks, type UsualPick } from '@marsa/core/quotes';
import { localParts, zonedTime } from '@marsa/core/time';
import { and, asc, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { MANUAL_REQUEST_PREFIX } from './manual-request';
import { createShipment, type ShipmentInput } from './shipments';
import { nextSequenceValue } from '../sequences';
import {
  approvals,
  checks,
  mailboxes,
  messages,
  organizations,
  quotes,
  shipmentEvents,
  shipments,
  users,
} from '../schema';

// Quotes as the approval screen shows them (02 §2.5.2): the quote with its original request, the
// customer's history and the checks that ran.

export async function getQuoteDetail(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select({
      quote: quotes,
      customerName: organizations.name,
      shipmentRef: shipments.ref,
      request: {
        id: messages.id,
        subject: messages.subject,
        bodyText: messages.bodyText,
        fromName: messages.fromName,
        fromAddress: messages.fromAddress,
        forwardedByName: messages.forwardedByName,
        forwardedByAddress: messages.forwardedByAddress,
        receivedAt: messages.receivedAt,
        channel: messages.channel,
        mailbox: mailboxes.address,
      },
    })
    .from(quotes)
    .leftJoin(organizations, eq(organizations.id, quotes.customerId))
    .leftJoin(shipments, eq(shipments.id, quotes.shipmentId))
    .leftJoin(messages, eq(messages.id, quotes.requestMessageId))
    .leftJoin(mailboxes, eq(mailboxes.id, messages.mailboxId))
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, id)))
    .limit(1);
  if (!row) return null;
  return {
    ...row.quote,
    customerName: row.customerName,
    shipmentRef: row.shipmentRef,
    request: row.request?.id ? row.request : null,
  };
}

export interface CustomerQuoteStats {
  quotesThisYear: number;
  won: number;
  wonPercent: number | null;
  usuallyPicks: UsualPick;
}

/** Quotes this (local) year, won count and share, and what the customer usually picks. */
export async function customerQuoteStats(
  scope: TenantDb,
  organizationId: string,
  options: { now: Date; timeZone: string },
): Promise<CustomerQuoteStats> {
  const year = localParts(options.now, options.timeZone).year;
  const yearStart = zonedTime(`${year}-01-01`, '00:00', options.timeZone);
  const rows = await unwrap(scope)
    .select({
      status: quotes.status,
      options: quotes.options,
      selectedOptionIndex: quotes.selectedOptionIndex,
    })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        and(eq(quotes.customerId, organizationId), gte(quotes.createdAt, yearStart)),
      ),
    );
  const won = rows.filter((r) => r.status === 'won');
  return {
    quotesThisYear: rows.length,
    won: won.length,
    wonPercent: rows.length ? Math.round((won.length / rows.length) * 100) : null,
    usuallyPicks: usuallyPicks(won),
  };
}

/** Checks on a subject (a quote, an invoice, a shipment), oldest first. */
export async function checksFor(
  scope: TenantDb,
  subjectType: 'quote' | 'supplier_invoice' | 'shipment' | 'document',
  subjectId: string,
) {
  return unwrap(scope)
    .select()
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        and(eq(checks.subjectType, subjectType), eq(checks.subjectId, subjectId)),
      ),
    )
    .orderBy(asc(checks.createdAt));
}

const QUOTE_SEQUENCE_START = 1001;

/** The quote already made from a request message (a retried job continues it instead of a second one). */
export async function quoteForMessage(scope: TenantDb, messageId: string) {
  const [row] = await unwrap(scope)
    .select({ id: quotes.id, number: quotes.number, status: quotes.status })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.requestMessageId, messageId)))
    .orderBy(asc(quotes.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * A revision of the quote not yet sent ("Can you do better?"), with its pending approval: a retried job or
 * a second "any update?" must not draft another one for the customer.
 */
export async function openRevisionOf(scope: TenantDb, parentQuoteId: string) {
  const [row] = await unwrap(scope)
    .select({ id: quotes.id, approvalId: approvals.id })
    .from(quotes)
    .leftJoin(
      approvals,
      and(
        eq(approvals.tenantId, quotes.tenantId),
        eq(approvals.subjectId, quotes.id),
        eq(approvals.kind, 'send_quote'),
        eq(approvals.status, 'pending'),
      ),
    )
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        eq(quotes.parentQuoteId, parentQuoteId),
        inArray(quotes.status, ['extracting', 'pricing', 'needs_rates', 'draft', 'pending_approval']),
      ),
    )
    .orderBy(asc(quotes.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * The latest revision of each of these quotes, whatever its state, with the approval waiting on it: the
 * parent's page and the advisory's table point to it.
 */
export async function latestRevisionsOf(scope: TenantDb, parentQuoteIds: string[]) {
  if (parentQuoteIds.length === 0) return new Map<string, Revision>();
  const rows = await unwrap(scope)
    .select({
      parentQuoteId: quotes.parentQuoteId,
      id: quotes.id,
      number: quotes.number,
      status: quotes.status,
      options: quotes.options,
      selectedOptionIndex: quotes.selectedOptionIndex,
      approvalId: approvals.id,
    })
    .from(quotes)
    .leftJoin(
      approvals,
      and(
        eq(approvals.tenantId, quotes.tenantId),
        eq(approvals.subjectType, 'quote'),
        eq(approvals.subjectId, quotes.id),
        eq(approvals.kind, 'send_quote'),
        eq(approvals.status, 'pending'),
      ),
    )
    .where(tenantWhere(scope, quotes.tenantId, inArray(quotes.parentQuoteId, parentQuoteIds)))
    .orderBy(desc(quotes.createdAt), desc(quotes.number));
  const latest = new Map<string, Revision>();
  for (const { parentQuoteId, ...r } of rows)
    if (parentQuoteId && !latest.has(parentQuoteId)) latest.set(parentQuoteId, r);
  return latest;
}

export interface Revision {
  id: string;
  number: string;
  status: QuoteStatus;
  options: Array<Record<string, unknown>>;
  selectedOptionIndex: number | null;
  approvalId: string | null;
}

/** Every quote made from one request (several routes in one email make one quote each). */
export async function quotesForMessage(scope: TenantDb, messageId: string) {
  return unwrap(scope)
    .select({ id: quotes.id, number: quotes.number, status: quotes.status })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.requestMessageId, messageId)))
    .orderBy(asc(quotes.createdAt), asc(quotes.number));
}

/** A new quote for a request (02 §3.6 step 1): its number from the tenant's counter, status `extracting`. */
export async function createQuote(
  scope: TenantDb,
  input: {
    customerId: string | null;
    contactId: string | null;
    requestMessageId: string | null;
    requestReceivedAt: Date | null;
    shipmentId: string | null;
    sourceChannel: 'email' | 'whatsapp' | 'manual' | 'tender';
    currency: string;
    /** A revision of a sent quote ("can you do better?"): the parent then gets no more follow-ups. */
    parentQuoteId?: string | null;
    now: Date;
  },
): Promise<{ id: string; number: string }> {
  const number = `Q-${await nextSequenceValue(scope, 'quote', QUOTE_SEQUENCE_START)}`;
  const [row] = await unwrap(scope)
    .insert(quotes)
    .values({
      tenantId: scope.tenantId,
      number,
      customerId: input.customerId,
      contactId: input.contactId,
      requestMessageId: input.requestMessageId,
      requestReceivedAt: input.requestReceivedAt,
      shipmentId: input.shipmentId,
      sourceChannel: input.sourceChannel,
      currency: input.currency,
      parentQuoteId: input.parentQuoteId ?? null,
      status: 'extracting',
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning({ id: quotes.id });
  return { id: row!.id, number };
}

/** What the request says, as read (02 §3.6 step 2): the lane, the cargo and the evidence per field. */
export async function saveQuoteRequest(
  scope: TenantDb,
  id: string,
  input: {
    mode: Mode | null;
    direction: ShipmentDirection | null;
    originCode: string | null;
    originName: string | null;
    destinationCode: string | null;
    destinationName: string | null;
    cargo: Record<string, unknown>;
    extractedEvidence: Record<string, unknown>;
    /** Air and road: kept with the request so partner prices per kg use it too (02 §3.7 step 6). */
    chargeableWeightKg?: number | null;
    status: QuoteStatus;
    handedToPersonReason?: string | null;
    now: Date;
  },
): Promise<void> {
  const { now, ...values } = input;
  await unwrap(scope)
    .update(quotes)
    .set({ ...values, updatedAt: now })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, id)));
}

/**
 * Claims a quote for pricing (needs rates or a draft → pricing), so the reply job and the deadline job
 * never price it at the same time. A claim left for 5 minutes (the run failed half-way) can be taken
 * again by the retry. False when someone else has it, or it moved on.
 */
export async function claimForPricing(scope: TenantDb, id: string, now: Date): Promise<boolean> {
  const stale = new Date(now.getTime() - 5 * 60_000);
  const rows = await unwrap(scope)
    .update(quotes)
    .set({ status: 'pricing', updatedAt: now })
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        eq(quotes.id, id),
        or(
          inArray(quotes.status, ['needs_rates', 'draft']),
          and(eq(quotes.status, 'pricing'), lt(quotes.updatedAt, stale)),
        ),
      ),
    )
    .returning({ id: quotes.id });
  return rows.length > 0;
}

/** The priced options (02 §3.6 steps 9–11) and the quote's validity; status `pending_approval` follows the draft. */
export async function saveQuotePricing(
  scope: TenantDb,
  id: string,
  input: {
    options: Array<Record<string, unknown>>;
    chargeableWeightKg: number | null;
    validUntil: string | null;
    status: QuoteStatus;
    /** The options' currency (a customer's quote-currency rule); unchanged when not given. */
    currency?: string;
    now: Date;
  },
): Promise<void> {
  await unwrap(scope)
    .update(quotes)
    .set({
      ...(input.currency ? { currency: input.currency } : {}),
      options: input.options,
      chargeableWeightKg: input.chargeableWeightKg,
      validUntil: input.validUntil,
      status: input.status,
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, id)));
}

export async function setQuoteStatus(
  scope: TenantDb,
  id: string,
  input: { status: QuoteStatus; handedToPersonReason?: string | null; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(quotes)
    .set({
      status: input.status,
      ...(input.handedToPersonReason !== undefined
        ? { handedToPersonReason: input.handedToPersonReason }
        : {}),
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.id, id)));
}

/** The quote's rule checks, replaced on every pricing run (02 §3.6 step 11). */
export async function replaceQuoteChecks(
  scope: TenantDb,
  quoteId: string,
  rows: Array<{
    kind: 'quote_rules' | 'margin_floor';
    field: string;
    result: 'pass' | 'warn' | 'fail';
    message: string;
  }>,
): Promise<void> {
  await unwrap(scope)
    .delete(checks)
    .where(
      tenantWhere(scope, checks.tenantId, eq(checks.subjectType, 'quote'), eq(checks.subjectId, quoteId)),
    );
  if (rows.length === 0) return;
  await unwrap(scope)
    .insert(checks)
    .values(
      rows.map((r) => ({
        tenantId: scope.tenantId,
        kind: r.kind,
        subjectType: 'quote' as const,
        subjectId: quoteId,
        field: r.field,
        result: r.result,
        severity:
          r.result === 'fail'
            ? ('crit' as const)
            : r.result === 'warn'
              ? ('warn' as const)
              : ('info' as const),
        status: r.result === 'pass' ? ('resolved' as const) : ('open' as const),
        message: r.message,
        details: {},
      })),
    );
}

/** "Pricing Officer drafted Q-1195" on the shipment's timeline when the quote belongs to one. */
export async function recordQuoteDrafted(
  scope: TenantDb,
  input: { shipmentId: string | null; approvalId: string; title: string; now: Date },
): Promise<void> {
  if (!input.shipmentId) return;
  await unwrap(scope)
    .insert(shipmentEvents)
    .values({
      tenantId: scope.tenantId,
      shipmentId: input.shipmentId,
      kind: 'quote_drafted',
      title: input.title,
      actorType: 'crew',
      actorRoleKey: 'pricing_officer',
      approvalId: input.approvalId,
      occurredAt: input.now,
    })
    .onConflictDoNothing();
}

/**
 * What happened to a quote (02 §2.9 quote detail): the decisions on it (the draft, follow-ups) and the
 * conversation in the request's thread, oldest first.
 */
export async function quoteActivity(scope: TenantDb, quoteId: string, requestMessageId: string | null) {
  const db = unwrap(scope);
  const decisions = await db
    .select({
      id: approvals.id,
      kind: approvals.kind,
      status: approvals.status,
      crewRoleKey: approvals.crewRoleKey,
      /** The drafted message, shown beside the next step while it waits. */
      payload: approvals.payload,
      edited: approvals.edited,
      createdAt: approvals.createdAt,
      decidedAt: approvals.decidedAt,
      executedAt: approvals.executedAt,
      decidedByName: users.name,
    })
    .from(approvals)
    .leftJoin(users, and(eq(users.id, approvals.decidedBy), eq(users.tenantId, approvals.tenantId)))
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.subjectType, 'quote'),
        eq(approvals.subjectId, quoteId),
      ),
    )
    .orderBy(asc(approvals.createdAt));
  const [request] = requestMessageId
    ? await db
        .select({ threadId: messages.threadId })
        .from(messages)
        .where(tenantWhere(scope, messages.tenantId, eq(messages.id, requestMessageId)))
    : [];
  const thread = request?.threadId
    ? or(eq(messages.threadId, request.threadId), eq(messages.id, requestMessageId!))
    : requestMessageId
      ? eq(messages.id, requestMessageId)
      : undefined;
  const conversation = thread
    ? await db
        .select({
          id: messages.id,
          direction: messages.direction,
          channel: messages.channel,
          fromName: messages.fromName,
          fromAddress: messages.fromAddress,
          forwardedByName: messages.forwardedByName,
          forwardedByAddress: messages.forwardedByAddress,
          subject: messages.subject,
          bodyText: messages.bodyText,
          summary: messages.summary,
          at: sql<Date>`coalesce(${messages.receivedAt}, ${messages.sentAt}, ${messages.createdAt})`,
        })
        .from(messages)
        .where(tenantWhere(scope, messages.tenantId, eq(messages.source, 'live'), thread))
        .orderBy(asc(sql`coalesce(${messages.receivedAt}, ${messages.sentAt}, ${messages.createdAt})`))
    : [];
  return {
    decisions,
    conversation: conversation.map((m) => ({ ...m, at: new Date(m.at) })),
  };
}

export type OutcomeResult =
  | { ok: true; shipmentId: string | null; openedRef: string | null }
  | { ok: false; reason: 'not_found' | 'already_decided' | 'in_progress' };

// Not while a draft waits for approval or partners: that decision comes first.
const DECIDABLE: QuoteStatus[] = ['draft', 'sent', 'expired'];

/**
 * A person records the outcome (02 §2.9 "Mark won" / "Mark lost"): the customer may have answered by
 * phone. Follow-ups still waiting are withdrawn. A quote decided already is left as it is (two people
 * marking it at once).
 */
export async function recordOutcome(
  scope: TenantDb,
  id: string,
  input: {
    outcome: 'won' | 'lost';
    reason: string | null;
    selectedOptionIndex: number | null;
    shipmentId: string | null;
    /** Won without a shipment to link: a new booking from the quote, made only if the outcome is recorded. */
    newShipment?: ShipmentInput | null;
    now: Date;
  },
): Promise<OutcomeResult> {
  return inTransaction(scope, async (tx) => {
    const [row] = await unwrap(tx)
      .update(quotes)
      .set({
        status: input.outcome,
        outcomeAt: input.now,
        // A suggestion waiting for confirmation is answered by any recorded outcome.
        suggestedOutcome: null,
        outcomeReason: input.outcome === 'lost' ? input.reason : null,
        ...(input.outcome === 'won'
          ? {
              selectedOptionIndex: input.selectedOptionIndex,
              ...(input.shipmentId ? { shipmentId: input.shipmentId } : {}),
            }
          : {}),
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, id), inArray(quotes.status, DECIDABLE)))
      .returning({ id: quotes.id, number: quotes.number, shipmentId: quotes.shipmentId });
    if (!row) {
      const [exists] = await unwrap(tx)
        .select({ status: quotes.status })
        .from(quotes)
        .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, id)));
      if (!exists) return { ok: false, reason: 'not_found' };
      return {
        ok: false,
        reason: ['won', 'lost', 'cancelled'].includes(exists.status) ? 'already_decided' : 'in_progress',
      };
    }
    // The booking is made inside the same transaction, after the quote was claimed: two clicks never
    // open two shipments.
    let openedRef: string | null = null;
    let shipmentId = row.shipmentId;
    if (input.outcome === 'won' && !shipmentId && input.newShipment) {
      const shipment = await createShipment(
        tx,
        { ...input.newShipment, quoteId: row.id },
        { generateRequirements: true },
      );
      await unwrap(tx)
        .update(quotes)
        .set({ shipmentId: shipment.id })
        .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, row.id)));
      shipmentId = shipment.id;
      openedRef = shipment.ref;
    }
    await unwrap(tx)
      .update(approvals)
      .set({ status: 'cancelled', decisionNote: `Quote marked ${input.outcome}`, updatedAt: input.now })
      .where(
        tenantWhere(
          tx,
          approvals.tenantId,
          eq(approvals.subjectType, 'quote'),
          eq(approvals.subjectId, id),
          eq(approvals.kind, 'send_followup'),
          eq(approvals.status, 'pending'),
        ),
      );
    await writeAudit(tx, {
      action: `quote.marked_${input.outcome}`,
      summary: `Quote ${row.number} marked ${input.outcome}${input.reason && input.outcome === 'lost' ? ` (${input.reason})` : ''}`,
      subjectType: 'quote',
      subjectId: row.id,
      details: { reason: input.reason, selectedOptionIndex: input.selectedOptionIndex },
    });
    return { ok: true, shipmentId, openedRef };
  });
}

/**
 * A request typed in by a salesperson ("New quote", 02 §2.9): stored as the customer's request in the
 * quotes mailbox, so the same pricing pipeline reads it and the reply goes out from that mailbox (as a
 * new email: there is nothing to reply to). Null when the tenant has no mailbox to send from.
 */
export async function createManualRequest(
  scope: TenantDb,
  input: {
    /** One per form: a second submit of the same form finds the first request. */
    requestKey: string;
    organizationId: string;
    contactId: string | null;
    fromName: string | null;
    fromAddress: string | null;
    subject: string;
    bodyText: string;
    now: Date;
  },
): Promise<{ messageId: string; created: boolean } | null> {
  const db = unwrap(scope);
  const boxes = await db
    .select({ id: mailboxes.id, connectionId: mailboxes.connectionId, purpose: mailboxes.purpose })
    .from(mailboxes)
    .where(tenantWhere(scope, mailboxes.tenantId, eq(mailboxes.isActive, true)))
    .orderBy(asc(mailboxes.createdAt));
  const box = boxes.find((b) => b.purpose === 'quotes') ?? boxes[0];
  if (!box) return null;
  const [row] = await db
    .insert(messages)
    .values({
      tenantId: scope.tenantId,
      channel: 'email',
      direction: 'inbound',
      mailboxId: box.id,
      connectionId: box.connectionId,
      externalId: `${MANUAL_REQUEST_PREFIX}${input.requestKey}`,
      fromName: input.fromName,
      fromAddress: input.fromAddress,
      subject: input.subject,
      bodyText: input.bodyText,
      receivedAt: input.now,
      classification: 'quote_request',
      classificationConfidence: 1,
      organizationId: input.organizationId,
      contactId: input.contactId,
      linkMethod: 'manual',
      status: 'processed',
      createdAt: input.now,
    })
    .onConflictDoNothing({ target: [messages.tenantId, messages.connectionId, messages.externalId] })
    .returning({ id: messages.id });
  if (row) return { messageId: row.id, created: true };
  const [first] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.connectionId, box.connectionId),
        eq(messages.externalId, `${MANUAL_REQUEST_PREFIX}${input.requestKey}`),
      ),
    );
  return first ? { messageId: first.id, created: false } : null;
}

/**
 * The customer's last quote for the same lane sent since `since` and still valid on `today` (02 §3.6 edge
 * case 9), other than `excludeId`; null when there is none.
 */
export async function earlierSameLane(
  scope: TenantDb,
  input: {
    customerId: string;
    mode: Mode;
    originCode: string;
    destinationCode: string;
    since: Date;
    today: string;
    excludeId: string;
  },
) {
  const [row] = await unwrap(scope)
    .select({
      id: quotes.id,
      number: quotes.number,
      sentAt: quotes.sentAt,
      validUntil: quotes.validUntil,
      options: quotes.options,
    })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        eq(quotes.customerId, input.customerId),
        eq(quotes.mode, input.mode),
        eq(quotes.originCode, input.originCode),
        eq(quotes.destinationCode, input.destinationCode),
        eq(quotes.status, 'sent'),
        gte(quotes.sentAt, input.since),
        gte(quotes.validUntil, input.today),
        sql`${quotes.id} <> ${input.excludeId}`,
      ),
    )
    .orderBy(sql`${quotes.sentAt} desc`)
    .limit(1);
  return row ?? null;
}

/** The newest quote of each shipment ("Q-1194"), for lines that name the quote (Home's Coming up). */
export async function latestQuoteByShipment(
  scope: TenantDb,
  shipmentIds: string[],
): Promise<Map<string, { id: string; number: string }>> {
  if (shipmentIds.length === 0) return new Map();
  const rows = await unwrap(scope)
    .select({ id: quotes.id, number: quotes.number, shipmentId: quotes.shipmentId })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, inArray(quotes.shipmentId, shipmentIds)))
    .orderBy(asc(quotes.createdAt));
  // Ascending, so the newest quote of a shipment is the one left in the map.
  return new Map(rows.map((r) => [r.shipmentId!, { id: r.id, number: r.number }]));
}

/**
 * The quote a customer's message answers when the Pricing Officer asked them for missing details (B257):
 * a quote still in draft whose question went out, in the same thread, or for a WhatsApp answer (no
 * thread) the sender's one such quote asked in the last three days. Null when none or unclear.
 */
export async function quoteAwaitingAnswer(
  scope: TenantDb,
  input: { threadId: string | null; fromAddress: string | null; organizationId: string | null; now: Date },
): Promise<{ id: string; number: string; requestMessageId: string } | null> {
  const since = new Date(input.now.getTime() - 3 * 86_400_000);
  const rows = await unwrap(scope).execute<{ id: string; number: string; request_message_id: string }>(sql`
    select q.id, q.number, q.request_message_id
    from quotes q
    join messages m on m.id = q.request_message_id and m.tenant_id = q.tenant_id
    where q.tenant_id = ${scope.tenantId} and q.status = 'draft'
      and exists (
        select 1 from approvals a
        where a.tenant_id = q.tenant_id and a.subject_type = 'quote' and a.subject_id = q.id
          and a.kind in ('send_email', 'send_whatsapp') and a.status in ('executed', 'copied')
          and a.evidence ? 'missing' and a.updated_at >= ${since})
      and ${
        input.threadId
          ? sql`m.thread_id = ${input.threadId}`
          : sql`(lower(m.from_address) = lower(${input.fromAddress ?? ''})
              or (${input.organizationId}::uuid is not null and q.customer_id = ${input.organizationId}::uuid))`
      }
    order by q.created_at desc
    limit 2`);
  // Two quotes waiting on the same person over WhatsApp: which one this answers is unclear.
  if (rows.rows.length !== 1 && !input.threadId) return null;
  const r = rows.rows[0];
  return r ? { id: r.id, number: r.number, requestMessageId: r.request_message_id } : null;
}
