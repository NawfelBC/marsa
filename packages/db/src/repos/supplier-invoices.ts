import type { EarlierInvoice, ExpectedCostLine, InvoiceCheck } from '@marsa/core/invoices';
import type { SupplierInvoiceStatus } from '@marsa/core/enums';
import { and, arrayContains, asc, desc, eq, gte, inArray, like, ne, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  accountingMappings,
  approvals,
  chargeCodes,
  checks,
  files,
  messages,
  organizations,
  quotes,
  shipments,
  supplierInvoices,
  type SupplierInvoiceLine,
} from '../schema';

// The Accounts Payable Officer's data (02 §3.4): one supplier invoice per file, the supplier and the
// shipment it belongs to, earlier invoices for the duplicate check, the expected cost from the quote,
// the charge-code cache, the check rows, and the posting result.

export type SupplierInvoice = typeof supplierInvoices.$inferSelect;

/** The invoice already made from this file, if any (re-runs and duplicates by delivery). */
export async function byFile(scope: TenantDb, fileId: string): Promise<SupplierInvoice | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(supplierInvoices)
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.fileId, fileId)))
    .limit(1);
  return row ?? null;
}

export async function getInvoice(scope: TenantDb, id: string): Promise<SupplierInvoice | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(supplierInvoices)
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.id, id)))
    .limit(1);
  return row ?? null;
}

export interface SupplierMatch {
  id: string;
  name: string;
  country: string | null;
  trn: string | null;
  /** The currency of most of its earlier invoices. */
  usualCurrency: string | null;
}

/**
 * The supplier (02 §3.4 step 2): the TRN exactly, else the normalised name, else the sender's email
 * domain. Null when none matches (a new supplier).
 */
export async function findSupplier(
  scope: TenantDb,
  input: {
    trn: string | null;
    nameNormalized: string | null;
    emailDomain: string | null;
    aiMatchedId: string | null;
  },
): Promise<SupplierMatch | null> {
  const db = unwrap(scope);
  const conditions = [
    input.aiMatchedId ? eq(organizations.id, input.aiMatchedId) : undefined,
    input.trn ? eq(organizations.trn, input.trn) : undefined,
    input.nameNormalized ? eq(organizations.nameNormalized, input.nameNormalized) : undefined,
    input.emailDomain ? arrayContains(organizations.emailDomains, [input.emailDomain]) : undefined,
  ];
  // In order of trust: TRN, name, domain; the AI's pick only among the candidates code gave it.
  for (const condition of [conditions[1], conditions[2], conditions[0], conditions[3]]) {
    if (!condition) continue;
    const [org] = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        country: organizations.country,
        trn: organizations.trn,
      })
      .from(organizations)
      .where(tenantWhere(scope, organizations.tenantId, condition))
      .orderBy(asc(organizations.createdAt))
      .limit(1);
    if (!org) continue;
    const [usual] = await db
      .select({ currency: supplierInvoices.currency, n: sql<number>`count(*)::int` })
      .from(supplierInvoices)
      .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.supplierId, org.id)))
      .groupBy(supplierInvoices.currency)
      .orderBy(desc(sql`count(*)`))
      .limit(1);
    return { ...org, usualCurrency: usual && usual.n >= 3 ? usual.currency : null };
  }
  return null;
}

/** Suppliers the sender may be, for the extraction prompt (06 §10: top 20 by sender domain). */
export async function knownSuppliers(scope: TenantDb, emailDomain: string | null) {
  const rows = await unwrap(scope)
    .select({ id: organizations.id, name: organizations.name, trn: organizations.trn })
    .from(organizations)
    .where(
      tenantWhere(
        scope,
        organizations.tenantId,
        or(
          inArray(organizations.kind, ['supplier', 'carrier', 'partner_agent']),
          emailDomain ? arrayContains(organizations.emailDomains, [emailDomain]) : undefined,
        ),
      ),
    )
    .orderBy(
      emailDomain
        ? desc(sql`${organizations.emailDomains} @> array[${emailDomain}]::text[]`)
        : asc(organizations.name),
      asc(organizations.name),
    )
    .limit(20);
  return rows;
}

/** The supplier's earlier invoices within the duplicate window (02 §3.4), this one excluded. */
export async function earlierInvoices(
  scope: TenantDb,
  input: { supplierId: string | null; excludeId: string | null; since: string; fileSha256: string | null },
): Promise<EarlierInvoice[]> {
  const rows = await unwrap(scope)
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      invoiceDate: supplierInvoices.invoiceDate,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      fileSha256: files.sha256,
    })
    .from(supplierInvoices)
    .leftJoin(
      files,
      and(eq(files.id, supplierInvoices.fileId), eq(files.tenantId, supplierInvoices.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        input.excludeId ? ne(supplierInvoices.id, input.excludeId) : undefined,
        ne(supplierInvoices.status, 'rejected'),
        or(
          input.supplierId
            ? and(
                eq(supplierInvoices.supplierId, input.supplierId),
                gte(supplierInvoices.invoiceDate, input.since),
              )
            : undefined,
          input.fileSha256 ? eq(files.sha256, input.fileSha256) : undefined,
        ),
      ),
    )
    .orderBy(desc(supplierInvoices.invoiceDate))
    .limit(200);
  return rows.map((r) => ({ ...r, totalMinor: r.totalMinor === null ? null : Number(r.totalMinor) }));
}

/**
 * The cost the shipment expected (02 §3.4): the cost lines of its quote's chosen option (the first
 * when none was chosen). Null when the shipment has no quote with cost lines.
 */
export async function expectedCost(
  scope: TenantDb,
  shipmentId: string,
): Promise<{ quoteId: string; quoteNumber: string; lines: ExpectedCostLine[] } | null> {
  const [s] = await unwrap(scope)
    .select({ quoteId: shipments.quoteId })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.id, shipmentId)))
    .limit(1);
  const [q] = await unwrap(scope)
    .select({
      id: quotes.id,
      number: quotes.number,
      options: quotes.options,
      selected: quotes.selectedOptionIndex,
    })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        s?.quoteId
          ? or(eq(quotes.id, s.quoteId), eq(quotes.shipmentId, shipmentId))
          : eq(quotes.shipmentId, shipmentId),
      ),
    )
    .orderBy(desc(quotes.createdAt))
    .limit(1);
  if (!q) return null;
  const option = q.options[q.selected ?? 0];
  const raw = Array.isArray(option?.costLines) ? (option.costLines as Array<Record<string, unknown>>) : [];
  const lines = raw
    .filter((l) => typeof l.amountMinor === 'number')
    .map((l) => ({
      chargeCode: typeof l.chargeCode === 'string' ? l.chargeCode : null,
      description: String(l.description ?? ''),
      amountMinor: l.amountMinor as number,
      currency: typeof l.currency === 'string' ? l.currency : 'AED',
    }));
  return lines.length ? { quoteId: q.id, quoteNumber: q.number, lines } : null;
}

/** Cached line → charge code mappings of a supplier (02 §3.4: the AI maps only what is new). */
export async function cachedChargeCodes(scope: TenantDb, organizationId: string | null) {
  return unwrap(scope)
    .select({ normalizedDescription: chargeCodes.normalizedDescription, chargeCode: chargeCodes.chargeCode })
    .from(chargeCodes)
    .where(
      tenantWhere(
        scope,
        chargeCodes.tenantId,
        eq(chargeCodes.sourceKind, 'supplier_invoice'),
        organizationId
          ? eq(chargeCodes.organizationId, organizationId)
          : sql`${chargeCodes.organizationId} is null`,
      ),
    )
    .limit(500);
}

export async function saveChargeCodes(
  scope: TenantDb,
  input: {
    organizationId: string | null;
    mappings: Array<{
      normalizedDescription: string;
      chargeCode: string;
      vatCategory: 'standard' | 'zero' | 'exempt' | 'out_of_scope';
      confidence: number;
    }>;
  },
) {
  if (input.mappings.length === 0) return;
  await unwrap(scope)
    .insert(chargeCodes)
    .values(
      input.mappings.map((m) => ({
        tenantId: scope.tenantId,
        sourceKind: 'supplier_invoice' as const,
        organizationId: input.organizationId,
        ...m,
      })),
    )
    .onConflictDoNothing();
}

export interface InvoiceRecord {
  fileId: string | null;
  documentId: string | null;
  supplierId: string | null;
  shipmentId: string | null;
  quoteId: string | null;
  invoiceNumber: string | null;
  invoiceNumberNormalized: string;
  invoiceDate: string | null;
  dueDate: string | null;
  currency: string;
  subtotalMinor: number | null;
  vatMinor: number | null;
  totalMinor: number | null;
  lines: SupplierInvoiceLine[];
  supplierTrn: string | null;
  documentKind: 'invoice' | 'credit_note' | 'proforma';
  extracted: Record<string, unknown> | null;
  aiCallId: string | null;
  receivedAt: Date;
}

/** Creates the invoice for a file once (unique per file); a repeat returns the stored one. */
export async function createFromFile(
  scope: TenantDb,
  input: InvoiceRecord,
): Promise<{ id: string; created: boolean }> {
  const [row] = await unwrap(scope)
    .insert(supplierInvoices)
    .values({
      tenantId: scope.tenantId,
      ...input,
      status: 'checking',
      isCreditNote: input.documentKind === 'credit_note',
    })
    .onConflictDoNothing()
    .returning({ id: supplierInvoices.id });
  if (row) return { id: row.id, created: true };
  const existing = input.fileId ? await byFile(scope, input.fileId) : null;
  if (!existing) throw new Error('supplier invoice insert returned no row');
  return { id: existing.id, created: false };
}

/**
 * The checks of one run, replacing the invoice's earlier check rows of the same kinds, and its status
 * (02 §3.4 step 4). A check a person already resolved keeps its resolution when it still fails the same way.
 */
export async function saveChecks(
  scope: TenantDb,
  input: {
    invoiceId: string;
    checks: InvoiceCheck[];
    status: SupplierInvoiceStatus;
    rejectedReason?: string | null;
    now: Date;
  },
): Promise<Array<{ id: string; kind: string; result: string }>> {
  return inTransaction(scope, async (tx) => {
    await unwrap(tx)
      .delete(checks)
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.subjectType, 'supplier_invoice'),
          eq(checks.subjectId, input.invoiceId),
          eq(checks.status, 'open'),
        ),
      );
    const rows = input.checks.length
      ? await unwrap(tx)
          .insert(checks)
          .values(
            input.checks.map((c) => ({
              tenantId: tx.tenantId,
              kind: c.kind,
              subjectType: 'supplier_invoice' as const,
              subjectId: input.invoiceId,
              result: c.result,
              severity: c.severity,
              message: c.message,
              details: c.details,
              status: c.result === 'pass' ? ('resolved' as const) : ('open' as const),
              createdAt: input.now,
            })),
          )
          .returning({ id: checks.id, kind: checks.kind, result: checks.result })
      : [];
    await unwrap(tx)
      .update(supplierInvoices)
      .set({
        status: input.status,
        checkedAt: input.now,
        rejectedReason: input.rejectedReason ?? null,
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, supplierInvoices.tenantId, eq(supplierInvoices.id, input.invoiceId)));
    return rows;
  });
}

export async function checksOf(scope: TenantDb, invoiceId: string) {
  return unwrap(scope)
    .select()
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'supplier_invoice'),
        eq(checks.subjectId, invoiceId),
        ne(checks.status, 'dismissed'),
      ),
    )
    .orderBy(asc(checks.createdAt));
}

/** Invoices whose checks all passed and that no live batch holds yet (D8). */
export async function readyToPost(scope: TenantDb) {
  return unwrap(scope)
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      supplierId: supplierInvoices.supplierId,
    })
    .from(supplierInvoices)
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.status, 'ready_to_post')))
    .orderBy(asc(supplierInvoices.receivedAt));
}

export async function setStatus(
  scope: TenantDb,
  ids: string[],
  status: SupplierInvoiceStatus,
  now: Date,
  from?: SupplierInvoiceStatus[],
) {
  if (ids.length === 0) return;
  await unwrap(scope)
    .update(supplierInvoices)
    .set({ status, updatedAt: now })
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        inArray(supplierInvoices.id, ids),
        from ? inArray(supplierInvoices.status, from) : undefined,
      ),
    );
}

/** A bill posted to the accounting system (02 §3.4 step 5): its reference, and the audit line. */
export async function markPosted(
  scope: TenantDb,
  input: { invoiceId: string; postingRef: string; now: Date; summary: string },
) {
  await inTransaction(scope, async (tx) => {
    await unwrap(tx)
      .update(supplierInvoices)
      .set({ status: 'posted', postingRef: input.postingRef, postedAt: input.now, updatedAt: input.now })
      .where(tenantWhere(tx, supplierInvoices.tenantId, eq(supplierInvoices.id, input.invoiceId)));
    await writeAudit(tx, {
      action: 'invoice.posted',
      summary: input.summary,
      subjectType: 'supplier_invoice',
      subjectId: input.invoiceId,
      details: { postingRef: input.postingRef },
      feed: true,
    });
  });
}

/** Where an invoice came from, for the screen and the supplier query: the email and its sender. */
export async function sourceOf(scope: TenantDb, invoiceId: string) {
  const [row] = await unwrap(scope)
    .select({
      messageId: messages.id,
      fromAddress: messages.fromAddress,
      fromName: messages.fromName,
      mailboxId: messages.mailboxId,
      receivedAt: messages.receivedAt,
      filename: files.filename,
      fileId: files.id,
    })
    .from(supplierInvoices)
    .leftJoin(
      files,
      and(eq(files.id, supplierInvoices.fileId), eq(files.tenantId, supplierInvoices.tenantId)),
    )
    .leftJoin(
      messages,
      and(eq(messages.id, files.messageId), eq(messages.tenantId, supplierInvoices.tenantId)),
    )
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.id, invoiceId)))
    .limit(1);
  return row ?? null;
}

/** Whether today's batch was already prepared (D8: one a day; "Prepare now" makes another on purpose). */
export async function batchPreparedOn(scope: TenantDb, day: string): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'post_supplier_invoice'),
        like(approvals.idempotencyKey, `post_supplier_invoice:batch:${day}:%`),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Charge code → account and tax code (Settings › Invoices), required before posting to Zoho. */
export async function accountMappings(
  scope: TenantDb,
): Promise<Map<string, { accountCode: string; taxCode: string | null }>> {
  const rows = await unwrap(scope)
    .select({
      chargeCode: accountingMappings.chargeCode,
      accountCode: accountingMappings.accountCode,
      taxCode: accountingMappings.taxCode,
    })
    .from(accountingMappings)
    .where(tenantWhere(scope, accountingMappings.tenantId));
  return new Map(rows.map((r) => [r.chargeCode, { accountCode: r.accountCode, taxCode: r.taxCode }]));
}

export async function saveAccountMapping(
  scope: TenantDb,
  input: { chargeCode: string; accountCode: string; taxCode: string | null },
) {
  await unwrap(scope)
    .insert(accountingMappings)
    .values({ tenantId: scope.tenantId, ...input })
    .onConflictDoUpdate({
      target: [accountingMappings.tenantId, accountingMappings.chargeCode],
      set: { accountCode: input.accountCode, taxCode: input.taxCode },
    });
}
