import type { BilledCostLine, EarlierInvoice, ExpectedCostLine, InvoiceCheck } from '@marsa/core/invoices';
import type { SupplierInvoiceStatus } from '@marsa/core/enums';
import { alias } from 'drizzle-orm/pg-core';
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

/**
 * The supplier's earlier invoices within the duplicate window (02 §3.4), plus its earlier invoices for the
 * same shipment whatever their date (B109), this one excluded.
 */
export async function earlierInvoices(
  scope: TenantDb,
  input: {
    supplierId: string | null;
    excludeId: string | null;
    since: string;
    fileSha256: string | null;
    shipmentId?: string | null;
  },
): Promise<EarlierInvoice[]> {
  const rows = await unwrap(scope)
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      invoiceDate: supplierInvoices.invoiceDate,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      fileSha256: files.sha256,
      shipmentId: supplierInvoices.shipmentId,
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
          input.supplierId && input.shipmentId
            ? and(
                eq(supplierInvoices.supplierId, input.supplierId),
                eq(supplierInvoices.shipmentId, input.shipmentId),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(desc(supplierInvoices.invoiceDate))
    .limit(200);
  return rows.map((r) => ({ ...r, totalMinor: r.totalMinor === null ? null : Number(r.totalMinor) }));
}

/**
 * The lines the shipment's other supplier invoices bill (B109), by any supplier: those passed, waiting for
 * posting or posted. Flagged, rejected and duplicate invoices are not paid, so they bill nothing yet;
 * credit notes and proformas are left out.
 */
export async function billedOnShipment(
  scope: TenantDb,
  input: { shipmentId: string; excludeId: string },
): Promise<BilledCostLine[]> {
  const rows = await unwrap(scope)
    .select({
      invoiceNumber: supplierInvoices.invoiceNumber,
      currency: supplierInvoices.currency,
      lines: supplierInvoices.lines,
    })
    .from(supplierInvoices)
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        eq(supplierInvoices.shipmentId, input.shipmentId),
        ne(supplierInvoices.id, input.excludeId),
        eq(supplierInvoices.documentKind, 'invoice'),
        inArray(supplierInvoices.status, ['ready_to_post', 'pending_approval', 'posted']),
      ),
    )
    .orderBy(asc(supplierInvoices.createdAt))
    .limit(200);
  return rows.flatMap((r) =>
    r.lines.map((l) => ({
      chargeCode: l.chargeCode ?? null,
      description: l.description,
      amountMinor: l.amountMinor,
      currency: r.currency,
      invoiceNumber: r.invoiceNumber,
    })),
  );
}

/**
 * The cost the shipment expected (02 §3.4): the cost lines of its quote's chosen option (the recommended
 * one when none was chosen, else the first). Null when the shipment has no quote with cost lines.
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
  const recommended = q.options.findIndex((o) => o.recommended === true);
  const option = q.options[q.selected ?? (recommended >= 0 ? recommended : 0)];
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
export async function cachedChargeCodes(
  scope: TenantDb,
  organizationId: string | null,
  sourceKind: 'supplier_invoice' | 'customer_invoice' = 'supplier_invoice',
) {
  return unwrap(scope)
    .select({ normalizedDescription: chargeCodes.normalizedDescription, chargeCode: chargeCodes.chargeCode })
    .from(chargeCodes)
    .where(
      tenantWhere(
        scope,
        chargeCodes.tenantId,
        eq(chargeCodes.sourceKind, sourceKind),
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
    sourceKind?: 'supplier_invoice' | 'customer_invoice';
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
        sourceKind: input.sourceKind ?? ('supplier_invoice' as const),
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

/**
 * Claims every invoice ready to post for a new batch in one statement (ready → waiting for approval), so
 * two batches prepared at the same moment never hold the same invoice.
 */
export async function claimReadyToPost(scope: TenantDb, now: Date) {
  return unwrap(scope)
    .update(supplierInvoices)
    .set({ status: 'pending_approval', updatedAt: now })
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.status, 'ready_to_post')))
    .returning({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
    });
}

/**
 * A supplier's corrected copy (same supplier and number, another file) replaces a flagged original: the
 * original is closed as not for payment, its open checks resolved, so the copy is checked on its own and
 * not flagged as a duplicate of the invoice it corrects. Returns the originals replaced.
 */
export async function supersedeFlagged(
  scope: TenantDb,
  input: {
    supplierId: string;
    invoiceNumberNormalized: string;
    keepId: string;
    fileSha256: string;
    now: Date;
  },
): Promise<string[]> {
  return inTransaction(scope, async (tx) => {
    const originals = await unwrap(tx)
      .select({ id: supplierInvoices.id, sha: files.sha256, number: supplierInvoices.invoiceNumber })
      .from(supplierInvoices)
      .leftJoin(
        files,
        and(eq(files.id, supplierInvoices.fileId), eq(files.tenantId, supplierInvoices.tenantId)),
      )
      .where(
        tenantWhere(
          tx,
          supplierInvoices.tenantId,
          eq(supplierInvoices.supplierId, input.supplierId),
          eq(supplierInvoices.invoiceNumberNormalized, input.invoiceNumberNormalized),
          eq(supplierInvoices.status, 'flagged'),
          ne(supplierInvoices.id, input.keepId),
        ),
      );
    // The very same file again is a re-send, not a correction: the duplicate check handles it.
    const replaced = originals.filter((o) => o.sha !== input.fileSha256).map((o) => o.id);
    if (replaced.length === 0) return [];
    await unwrap(tx)
      .update(supplierInvoices)
      .set({
        status: 'rejected',
        rejectedReason: 'Replaced by a corrected copy from the supplier',
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, supplierInvoices.tenantId, inArray(supplierInvoices.id, replaced)));
    await unwrap(tx)
      .update(checks)
      .set({ status: 'resolved', resolution: 'corrected_document', resolvedAt: input.now })
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.subjectType, 'supplier_invoice'),
          inArray(checks.subjectId, replaced),
          eq(checks.status, 'open'),
        ),
      );
    for (const id of replaced) {
      await writeAudit(tx, {
        action: 'invoice.superseded',
        summary: 'Closed: the supplier sent a corrected copy',
        subjectType: 'supplier_invoice',
        subjectId: id,
        details: { replacedBy: input.keepId },
      });
    }
    return replaced;
  });
}

/** Whether any approval (whatever its state) ever used this key: a decided one is never re-proposed. */
export async function approvalEverProposed(scope: TenantDb, idempotencyKey: string): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.idempotencyKey, idempotencyKey)))
    .limit(1);
  return Boolean(row);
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
  input: { invoiceId: string; postingRef: string; now: Date; summary: string; corrected?: boolean },
) {
  await inTransaction(scope, async (tx) => {
    await unwrap(tx)
      .update(supplierInvoices)
      .set({ status: 'posted', postingRef: input.postingRef, postedAt: input.now, updatedAt: input.now })
      .where(tenantWhere(tx, supplierInvoices.tenantId, eq(supplierInvoices.id, input.invoiceId)));
    // Decided and paid: what was flagged on it is settled.
    await unwrap(tx)
      .update(checks)
      .set({
        status: 'resolved',
        // Posted with the corrected total, the error was caught; posted as it is, the difference was accepted.
        resolution: input.corrected ? 'corrected_document' : 'accepted_difference',
        resolvedAt: input.now,
      })
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.subjectType, 'supplier_invoice'),
          eq(checks.subjectId, input.invoiceId),
          eq(checks.status, 'open'),
        ),
      );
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
      fileSource: files.source,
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

/**
 * Whether today's batch was already prepared at or after the batch time (D8: one a day). A batch decided
 * earlier with "Post all" does not count, so invoices that became ready later still go out today.
 */
export async function batchPreparedOn(scope: TenantDb, day: string, since?: Date): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'post_supplier_invoice'),
        like(approvals.idempotencyKey, `post_supplier_invoice:batch:${day}:%`),
        since ? gte(approvals.createdAt, since) : undefined,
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

/**
 * Settings › Invoices: every charge code's account and tax code in one save (a blank account removes the
 * mapping), with one audit entry.
 */
export async function replaceAccountMappings(
  scope: TenantDb,
  rows: Array<{ chargeCode: string; accountCode: string | null; taxCode: string | null }>,
): Promise<{ mapped: number }> {
  return inTransaction(scope, async (tx) => {
    const keep = rows.filter((r) => r.accountCode);
    const drop = rows.filter((r) => !r.accountCode).map((r) => r.chargeCode);
    if (drop.length) {
      await unwrap(tx)
        .delete(accountingMappings)
        .where(tenantWhere(tx, accountingMappings.tenantId, inArray(accountingMappings.chargeCode, drop)));
    }
    for (const r of keep) {
      await saveAccountMapping(tx, {
        chargeCode: r.chargeCode,
        accountCode: r.accountCode!,
        taxCode: r.taxCode,
      });
    }
    await writeAudit(tx, {
      action: 'settings.updated',
      summary: `Updated the account mapping of ${keep.length} charge code${keep.length === 1 ? '' : 's'}`,
      subjectType: 'tenant',
      subjectId: tx.tenantId,
      details: { section: 'invoices', mapped: keep.map((r) => r.chargeCode), cleared: drop },
    });
    return { mapped: keep.length };
  });
}

const holds = (invoiceId: string) =>
  sql`${approvals.payload}->'invoiceIds' @> ${JSON.stringify([invoiceId])}::jsonb`;

/** The approval still waiting for a decision that would post this invoice: its own, or a batch holding it. */
export async function pendingPostingApproval(
  scope: TenantDb,
  invoiceId: string,
): Promise<{ id: string; title: string; batch: boolean } | null> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id, title: approvals.title, evidence: approvals.evidence })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'post_supplier_invoice'),
        eq(approvals.status, 'pending'),
        holds(invoiceId),
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(1);
  return row ? { id: row.id, title: row.title, batch: row.evidence.batch === true } : null;
}

export interface ReviewItem {
  id: string;
  invoiceNumber: string | null;
  supplierName: string | null;
  totalMinor: number | null;
  currency: string;
  receivedAt: Date | null;
  failed: Array<{ kind: string; message: string; details: Record<string, unknown> }>;
  /** Its own approval while it waits for a decision; null once decided (e.g. waiting for the supplier). */
  approvalId: string | null;
}

/**
 * "Needs review" (02 §2.8): flagged invoices, the ones waiting for a decision first (newest first), then
 * the ones waiting for the supplier (longest waiting first).
 */
export async function needsReview(scope: TenantDb): Promise<ReviewItem[]> {
  const database = unwrap(scope);
  const rows = await database
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      supplierName: organizations.name,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      receivedAt: supplierInvoices.receivedAt,
    })
    .from(supplierInvoices)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, supplierInvoices.supplierId),
        eq(organizations.tenantId, supplierInvoices.tenantId),
      ),
    )
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.status, 'flagged')));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [failed, pending] = await Promise.all([
    database
      .select({
        invoiceId: checks.subjectId,
        kind: checks.kind,
        message: checks.message,
        details: checks.details,
      })
      .from(checks)
      .where(
        tenantWhere(
          scope,
          checks.tenantId,
          eq(checks.subjectType, 'supplier_invoice'),
          inArray(checks.subjectId, ids),
          eq(checks.result, 'fail'),
          eq(checks.status, 'open'),
        ),
      )
      .orderBy(asc(checks.createdAt)),
    database
      .select({ id: approvals.id, subjectId: approvals.subjectId })
      .from(approvals)
      .where(
        tenantWhere(
          scope,
          approvals.tenantId,
          eq(approvals.kind, 'post_supplier_invoice'),
          eq(approvals.status, 'pending'),
          eq(approvals.subjectType, 'supplier_invoice'),
          inArray(approvals.subjectId, ids),
        ),
      ),
  ]);
  const items: ReviewItem[] = rows.map((r) => ({
    ...r,
    totalMinor: r.totalMinor === null ? null : Number(r.totalMinor),
    failed: failed.filter((f) => f.invoiceId === r.id).map(({ invoiceId: _id, ...f }) => f),
    approvalId: pending.find((p) => p.subjectId === r.id)?.id ?? null,
  }));
  const at = (i: ReviewItem) => i.receivedAt?.getTime() ?? 0;
  const waiting = items.filter((i) => i.approvalId).sort((a, b) => at(b) - at(a));
  const asked = items.filter((i) => !i.approvalId).sort((a, b) => at(a) - at(b));
  return [...waiting, ...asked];
}

/** The live batch approval, if today's batch is waiting for a decision (D8). */
export async function pendingBatch(
  scope: TenantDb,
): Promise<{ id: string; count: number; totalMinor: number } | null> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id, payload: approvals.payload, amountMinor: approvals.amountMinor })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'post_supplier_invoice'),
        eq(approvals.status, 'pending'),
        sql`${approvals.evidence}->>'batch' = 'true'`,
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(1);
  if (!row) return null;
  const ids = row.payload.invoiceIds;
  return {
    id: row.id,
    count: Array.isArray(ids) ? ids.length : 0,
    totalMinor: Number(row.amountMinor ?? 0),
  };
}

export interface InvoiceListFilters {
  status?: SupplierInvoiceStatus | undefined;
  /** Supplier name, invoice number or shipment reference. */
  q?: string | undefined;
  /** Received on or after / before, as instants. */
  from?: Date | undefined;
  to?: Date | undefined;
  limit: number;
  offset: number;
}

/** The full list (02 §2.8): every supplier invoice, newest first, with filters. */
export async function listInvoices(scope: TenantDb, filters: InvoiceListFilters) {
  const q = filters.q?.trim();
  const pattern = q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;

  const rows = await unwrap(scope)
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      supplierName: organizations.name,
      shipmentRef: shipments.ref,
      status: supplierInvoices.status,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      receivedAt: supplierInvoices.receivedAt,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(supplierInvoices)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, supplierInvoices.supplierId),
        eq(organizations.tenantId, supplierInvoices.tenantId),
      ),
    )
    .leftJoin(
      shipments,
      and(eq(shipments.id, supplierInvoices.shipmentId), eq(shipments.tenantId, supplierInvoices.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        filters.status ? eq(supplierInvoices.status, filters.status) : undefined,
        filters.from ? gte(supplierInvoices.receivedAt, filters.from) : undefined,
        filters.to ? sql`${supplierInvoices.receivedAt} < ${filters.to}` : undefined,
        pattern
          ? or(
              sql`${organizations.name} ilike ${pattern}`,
              sql`${supplierInvoices.invoiceNumber} ilike ${pattern}`,
              sql`${shipments.ref} ilike ${pattern}`,
            )
          : undefined,
      ),
    )
    .orderBy(desc(supplierInvoices.receivedAt), desc(supplierInvoices.id))
    .limit(filters.limit)
    .offset(filters.offset);
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map(({ total: _t, ...r }) => ({
      ...r,
      totalMinor: r.totalMinor === null ? null : Number(r.totalMinor),
    })),
  };
}

/** What the invoice detail shows around the invoice: supplier, shipment, customer and quote. */
export async function detailContext(scope: TenantDb, invoiceId: string) {
  const customers = alias(organizations, 'customers');
  const [row] = await unwrap(scope)
    .select({
      supplierName: organizations.name,
      shipmentRef: shipments.ref,
      customerName: customers.name,
      quoteNumber: quotes.number,
    })
    .from(supplierInvoices)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, supplierInvoices.supplierId),
        eq(organizations.tenantId, supplierInvoices.tenantId),
      ),
    )
    .leftJoin(
      shipments,
      and(eq(shipments.id, supplierInvoices.shipmentId), eq(shipments.tenantId, supplierInvoices.tenantId)),
    )
    .leftJoin(
      customers,
      and(eq(customers.id, shipments.customerId), eq(customers.tenantId, shipments.tenantId)),
    )
    .leftJoin(
      quotes,
      and(eq(quotes.id, supplierInvoices.quoteId), eq(quotes.tenantId, supplierInvoices.tenantId)),
    )
    .where(tenantWhere(scope, supplierInvoices.tenantId, eq(supplierInvoices.id, invoiceId)))
    .limit(1);
  return row ?? null;
}
