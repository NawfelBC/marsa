import { usuallyPicks, type UsualPick } from '@marsa/core/quotes';
import { startOfLocalDay, localParts } from '@marsa/core/time';
import { and, asc, eq, gte } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { checks, mailboxes, messages, organizations, quotes, shipments } from '../schema';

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
