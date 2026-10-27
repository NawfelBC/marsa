import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  checks,
  documentRequirements,
  messages,
  organizations,
  shipments,
  supplierInvoices,
} from '../schema';

// What an approval refers to, for its detail screen (02 §2.5.2): invoices, the missing document a chase
// is about, the checks behind a mismatch, the email to link and its candidate shipments.

export async function supplierInvoicesByIds(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      supplierName: organizations.name,
      currency: supplierInvoices.currency,
      subtotalMinor: supplierInvoices.subtotalMinor,
      vatMinor: supplierInvoices.vatMinor,
      totalMinor: supplierInvoices.totalMinor,
      supplierTrn: supplierInvoices.supplierTrn,
      status: supplierInvoices.status,
      invoiceDate: supplierInvoices.invoiceDate,
      shipmentRef: shipments.ref,
    })
    .from(supplierInvoices)
    .leftJoin(organizations, eq(organizations.id, supplierInvoices.supplierId))
    .leftJoin(shipments, eq(shipments.id, supplierInvoices.shipmentId))
    .where(tenantWhere(scope, supplierInvoices.tenantId, inArray(supplierInvoices.id, ids)))
    .orderBy(asc(supplierInvoices.invoiceNumber));
}

export async function requirementById(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select({
      id: documentRequirements.id,
      label: documentRequirements.label,
      docType: documentRequirements.docType,
      status: documentRequirements.status,
      dueAt: documentRequirements.dueAt,
      chaseCount: documentRequirements.chaseCount,
      lastChasedAt: documentRequirements.lastChasedAt,
      shipmentRef: shipments.ref,
      eta: shipments.eta,
    })
    .from(documentRequirements)
    .innerJoin(shipments, eq(shipments.id, documentRequirements.shipmentId))
    .where(tenantWhere(scope, documentRequirements.tenantId, eq(documentRequirements.id, id)))
    .limit(1);
  return row ?? null;
}

export async function checksByIds(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select()
    .from(checks)
    .where(tenantWhere(scope, checks.tenantId, inArray(checks.id, ids)))
    .orderBy(asc(checks.createdAt));
}

export async function shipmentRefs(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select({ id: shipments.id, ref: shipments.ref, eta: shipments.eta, etd: shipments.etd })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, inArray(shipments.id, ids)));
}

export async function messageForLinking(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select({
      id: messages.id,
      subject: messages.subject,
      fromName: messages.fromName,
      fromAddress: messages.fromAddress,
      forwardedByName: messages.forwardedByName,
      forwardedByAddress: messages.forwardedByAddress,
      bodyText: messages.bodyText,
      receivedAt: messages.receivedAt,
    })
    .from(messages)
    .where(tenantWhere(scope, messages.tenantId, and(eq(messages.id, id))))
    .limit(1);
  return row ?? null;
}

/** The latest inbound message from the customer after a draft was made (02 §2.5.3: show a banner). */
export async function customerMessageSince(scope: TenantDb, organizationId: string, since: Date) {
  const [row] = await unwrap(scope)
    .select({ id: messages.id, subject: messages.subject, receivedAt: messages.receivedAt })
    .from(messages)
    .where(
      tenantWhere(
        scope,
        messages.tenantId,
        eq(messages.organizationId, organizationId),
        eq(messages.direction, 'inbound'),
        gt(messages.receivedAt, since),
      ),
    )
    .orderBy(desc(messages.receivedAt))
    .limit(1);
  return row ?? null;
}
