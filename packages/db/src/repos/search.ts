import { normalizeOrganizationName } from '@marsa/core/names';
import { normalizeRefKey } from '@marsa/core/ref-extract';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { messages, organizations, quotes, shipments, supplierInvoices } from '../schema';

// Global search (02 §2.3 "Ctrl K" and /app/search): shipments by any of their references or customer,
// quotes by number or customer, supplier invoices by number or supplier, companies by name, tax number
// or email domain, and emails by subject or sender. References are matched the way the Operations
// Coordinator stores them (uppercase, no spaces or dashes). Every query is the company's own.

/** LIKE pattern for text typed by a person: % and _ are literal. */
const contains = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function search(scope: TenantDb, query: string, options: { limit?: number } = {}) {
  const q = query.trim().slice(0, 100);
  const limit = options.limit ?? 5;
  const empty = { shipments: [], quotes: [], invoices: [], organizations: [], messages: [] };
  if (q.length < 2) return empty;
  const key = normalizeRefKey(q);
  const like = contains(q);
  // "LLC" or "Co" normalise to nothing: then the name does not decide (it would match every company).
  const name = normalizeOrganizationName(q);
  const nameLike = name.trim() ? contains(name) : null;
  const keyPrefix = `${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const domain = q.includes('@')
    ? q.split('@').pop()!.toLowerCase()
    : q.includes('.')
      ? q.toLowerCase()
      : null;
  const customer = alias(organizations, 'customer');
  const supplier = alias(organizations, 'supplier');
  const db = unwrap(scope);

  const [shipmentRows, quoteRows, invoiceRows, orgRows, messageRows] = await Promise.all([
    db
      .select({
        id: shipments.id,
        ref: shipments.ref,
        mode: shipments.mode,
        originName: shipments.originName,
        destinationName: shipments.destinationName,
        customerName: customer.name,
      })
      .from(shipments)
      .leftJoin(
        customer,
        and(eq(customer.id, shipments.customerId), eq(customer.tenantId, shipments.tenantId)),
      )
      .where(
        tenantWhere(
          scope,
          shipments.tenantId,
          or(
            key.length >= 2
              ? sql`exists (select 1 from unnest(${shipments.refsNormalized}) r where r like ${keyPrefix})`
              : undefined,
            ilike(shipments.ref, like),
            ilike(customer.name, like),
          ),
        ),
      )
      .orderBy(desc(shipments.createdAt))
      .limit(limit),
    db
      .select({
        id: quotes.id,
        number: quotes.number,
        status: quotes.status,
        originName: quotes.originName,
        destinationName: quotes.destinationName,
        customerName: customer.name,
      })
      .from(quotes)
      .leftJoin(customer, and(eq(customer.id, quotes.customerId), eq(customer.tenantId, quotes.tenantId)))
      .where(tenantWhere(scope, quotes.tenantId, or(ilike(quotes.number, like), ilike(customer.name, like))))
      .orderBy(desc(quotes.createdAt))
      .limit(limit),
    db
      .select({
        id: supplierInvoices.id,
        invoiceNumber: supplierInvoices.invoiceNumber,
        totalMinor: supplierInvoices.totalMinor,
        currency: supplierInvoices.currency,
        status: supplierInvoices.status,
        supplierName: supplier.name,
      })
      .from(supplierInvoices)
      .leftJoin(
        supplier,
        and(eq(supplier.id, supplierInvoices.supplierId), eq(supplier.tenantId, supplierInvoices.tenantId)),
      )
      .where(
        tenantWhere(
          scope,
          supplierInvoices.tenantId,
          or(
            key.length >= 2 ? sql`${supplierInvoices.invoiceNumberNormalized} like ${keyPrefix}` : undefined,
            ilike(supplierInvoices.invoiceNumber, like),
            ilike(supplier.name, like),
          ),
        ),
      )
      .orderBy(desc(supplierInvoices.receivedAt))
      .limit(limit),
    db
      .select({
        id: organizations.id,
        name: organizations.name,
        kind: organizations.kind,
        roles: organizations.roles,
        trn: organizations.trn,
      })
      .from(organizations)
      .where(
        tenantWhere(
          scope,
          organizations.tenantId,
          or(
            nameLike ? ilike(organizations.nameNormalized, nameLike) : undefined,
            /^\d{6,}$/.test(q.replace(/\s/g, '')) ? eq(organizations.trn, q.replace(/\s/g, '')) : undefined,
            domain ? sql`${domain} = any(${organizations.emailDomains})` : undefined,
          ),
        ),
      )
      .orderBy(organizations.name)
      .limit(limit),
    db
      .select({
        id: messages.id,
        subject: messages.subject,
        fromName: messages.fromName,
        fromAddress: messages.fromAddress,
        channel: messages.channel,
        receivedAt: messages.receivedAt,
      })
      .from(messages)
      .where(
        tenantWhere(
          scope,
          messages.tenantId,
          eq(messages.direction, 'inbound'),
          // Past emails (M14) are not the tenant's live mail: found through Rates › Rate memory instead.
          eq(messages.source, 'live'),
          or(
            ilike(messages.subject, like),
            ilike(messages.fromAddress, like),
            ilike(messages.fromName, like),
          ),
        ),
      )
      .orderBy(desc(messages.receivedAt))
      .limit(limit),
  ]);
  return {
    shipments: shipmentRows,
    quotes: quoteRows,
    invoices: invoiceRows,
    organizations: orgRows,
    messages: messageRows,
  };
}

export type SearchResults = Awaited<ReturnType<typeof search>>;
