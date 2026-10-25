import type { Mode, QuoteStatus, ShipmentDirection } from '@marsa/core/enums';
import { usuallyPicks, type UsualPick } from '@marsa/core/quotes';
import { startOfLocalDay, localParts } from '@marsa/core/time';
import { and, asc, eq, gte } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { nextSequenceValue } from '../sequences';
import { checks, mailboxes, messages, organizations, quotes, shipmentEvents, shipments } from '../schema';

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
  const yearStart = startOfLocalDay(new Date(`${year}-01-01T12:00:00Z`), options.timeZone);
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

/** The priced options (02 §3.6 steps 9–11) and the quote's validity; status `pending_approval` follows the draft. */
export async function saveQuotePricing(
  scope: TenantDb,
  id: string,
  input: {
    options: Array<Record<string, unknown>>;
    chargeableWeightKg: number | null;
    validUntil: string | null;
    status: QuoteStatus;
    now: Date;
  },
): Promise<void> {
  await unwrap(scope)
    .update(quotes)
    .set({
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
