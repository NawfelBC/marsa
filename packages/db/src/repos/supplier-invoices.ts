import { expectedCostOf } from '@marsa/core/cost-control';
import {
  categoryKinds,
  type BilledCostLine,
  type EarlierInvoice,
  type ExpectedCostLine,
  type FlagCategory,
  type InvoiceCheck,
  type InvoiceCheckKind,
} from '@marsa/core/invoices';
import type { OrganizationKind, SupplierInvoiceStatus } from '@marsa/core/enums';
import { alias } from 'drizzle-orm/pg-core';
import {
  and,
  arrayContains,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  like,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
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
 * same shipment whatever their date (B152), this one excluded.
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
                // An invoice whose date could not be read is still a possible original.
                or(gte(supplierInvoices.invoiceDate, input.since), isNull(supplierInvoices.invoiceDate)),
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
 * The lines the shipment's other supplier invoices bill (B152), by any supplier: those passed, waiting for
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
  /** The tenant's charge codes, so an engine-priced option's lines map to them (B158). */
  costOf: { chargeCodes: string[]; baseCurrency: string },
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
  // Cost lines when the option has them (seeded or imported), else the engine's own lines (B158).
  const lines = expectedCostOf(option ?? null, costOf.chargeCodes, costOf.baseCurrency);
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

/** The latest email to the supplier about this invoice ("Ask supplier to correct"), drafted or decided. */
export async function supplierQuery(scope: TenantDb, invoiceId: string) {
  const [row] = await unwrap(scope)
    .select({
      id: approvals.id,
      status: approvals.status,
      payload: approvals.payload,
      createdAt: approvals.createdAt,
      decidedAt: approvals.decidedAt,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'send_email'),
        eq(approvals.subjectType, 'supplier_invoice'),
        eq(approvals.subjectId, invoiceId),
        ne(approvals.status, 'cancelled'),
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(1);
  if (!row) return null;
  const message = (row.payload.message ?? {}) as {
    to?: Array<{ email?: string; name?: string | null }>;
    subject?: string;
    body?: string;
    attachments?: unknown[];
  };
  return {
    id: row.id,
    status: row.status,
    to: (message.to ?? []).map((r) => r.name || r.email || '').filter(Boolean),
    subject: message.subject ?? '',
    body: message.body ?? '',
    attached: Array.isArray(message.attachments) && message.attachments.length > 0,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
  };
}

/**
 * The customer's supplier invoices not yet posted, newest first: the customer page looks in them for a cost
 * never billed to the customer (design/screens/CustomerDetail suggestion).
 */
export async function unpostedOnCustomer(scope: TenantDb, customerId: string, limit = 3): Promise<string[]> {
  const rows = await unwrap(scope)
    .select({ id: supplierInvoices.id })
    .from(supplierInvoices)
    .innerJoin(
      shipments,
      and(eq(shipments.id, supplierInvoices.shipmentId), eq(shipments.tenantId, supplierInvoices.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        eq(shipments.customerId, customerId),
        inArray(supplierInvoices.status, ['flagged', 'ready_to_post', 'pending_approval']),
      ),
    )
    .orderBy(desc(sql`coalesce(${supplierInvoices.receivedAt}, ${supplierInvoices.createdAt})`))
    .limit(limit);
  return rows.map((r) => r.id);
}

/** The Cost Controller's pending decision to bill a shipment's unbilled cost of this charge code (D31). */
export async function pendingBilling(
  scope: TenantDb,
  input: { shipmentId: string; chargeCode: string },
): Promise<{ id: string } | null> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'bill_unbilled_cost'),
        eq(approvals.status, 'pending'),
        eq(approvals.idempotencyKey, `bill_unbilled_cost:${input.shipmentId}:${input.chargeCode}`),
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(1);
  return row ?? null;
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

export type InvoiceView = 'review' | 'ready' | 'posted' | 'all';

export interface InvoiceFilter {
  supplierId?: string | undefined;
  /** The headline category of a flagged invoice (core `flagCategory`). */
  issue?: FlagCategory | undefined;
  /** Received on or after this instant. */
  receivedFrom?: Date | undefined;
  /** Supplier name, invoice number or shipment reference. */
  search?: string | undefined;
}

// "Ready to post" holds the clean invoices and the ones a batch waiting for approval holds (D8).
const VIEW_STATUSES: Record<InvoiceView, SupplierInvoiceStatus[] | null> = {
  review: ['flagged'],
  ready: ['ready_to_post', 'pending_approval'],
  posted: ['posted'],
  all: null,
};

const supplierJoin = and(
  eq(organizations.id, supplierInvoices.supplierId),
  eq(organizations.tenantId, supplierInvoices.tenantId),
);
const shipmentJoin = and(
  eq(shipments.id, supplierInvoices.shipmentId),
  eq(shipments.tenantId, supplierInvoices.tenantId),
);

const failedOpen = (kinds: InvoiceCheckKind[]) => sql`exists (
  select 1 from ${checks}
  where ${checks.tenantId} = ${supplierInvoices.tenantId}
    and ${checks.subjectType} = 'supplier_invoice'
    and ${checks.subjectId} = ${supplierInvoices.id}
    and ${checks.result} = 'fail'
    and ${checks.status} = 'open'
    and ${inArray(checks.kind, kinds)}
)`;

// A flagged invoice whose own posting approval still waits for a decision (not yet sent back).
const awaitingDecision = sql<boolean>`exists (
  select 1 from ${approvals}
  where ${approvals.tenantId} = ${supplierInvoices.tenantId}
    and ${approvals.kind} = 'post_supplier_invoice'
    and ${approvals.status} = 'pending'
    and ${approvals.subjectType} = 'supplier_invoice'
    and ${approvals.subjectId} = ${supplierInvoices.id}
)`;

function filterConditions(filter: InvoiceFilter): Array<SQL | undefined> {
  const q = filter.search?.trim();
  const pattern = q ? `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
  const issue = filter.issue ? categoryKinds(filter.issue) : null;
  return [
    filter.supplierId ? eq(supplierInvoices.supplierId, filter.supplierId) : undefined,
    filter.receivedFrom ? gte(supplierInvoices.receivedAt, filter.receivedFrom) : undefined,
    pattern
      ? or(
          sql`${organizations.name} ilike ${pattern}`,
          sql`${supplierInvoices.invoiceNumber} ilike ${pattern}`,
          sql`${shipments.ref} ilike ${pattern}`,
        )
      : undefined,
    issue ? failedOpen(issue.kinds) : undefined,
    issue && issue.earlier.length > 0 ? sql`not ${failedOpen(issue.earlier)}` : undefined,
  ];
}

const viewCondition = (view: InvoiceView) => {
  const statuses = VIEW_STATUSES[view];
  return statuses ? inArray(supplierInvoices.status, statuses) : undefined;
};

export interface InvoiceRow {
  id: string;
  invoiceNumber: string | null;
  supplierName: string | null;
  supplierKind: OrganizationKind | null;
  shipmentRef: string | null;
  status: SupplierInvoiceStatus;
  totalMinor: number | null;
  currency: string;
  receivedAt: Date | null;
  postingRef: string | null;
  rejectedReason: string | null;
  /** Its open failed checks (flagged invoices). */
  failed: Array<{ kind: string; message: string; details: Record<string, unknown> }>;
  /** Its own posting approval while it waits for a decision. */
  approvalId: string | null;
  /** The last time its posting was declined (e.g. "Asked supplier to confirm"), while it stays flagged. */
  declined: { note: string | null; at: Date } | null;
}

export interface InvoicePage {
  rows: InvoiceRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}

/**
 * One page of a view under the filter (02 §2.8). "Needs review" lists the invoices waiting for a decision
 * first (newest first), then the ones sent back to the supplier (longest waiting first); the other views
 * are newest first.
 */
export async function listInvoices(
  scope: TenantDb,
  input: { view: InvoiceView; filter: InvoiceFilter; page: number; pageSize: number },
): Promise<InvoicePage> {
  const database = unwrap(scope);
  const { pageSize } = input;
  const where = tenantWhere(
    scope,
    supplierInvoices.tenantId,
    viewCondition(input.view),
    ...filterConditions(input.filter),
  );
  const [counted] = await database
    .select({ n: count() })
    .from(supplierInvoices)
    .leftJoin(organizations, supplierJoin)
    .leftJoin(shipments, shipmentJoin)
    .where(where);
  const total = counted?.n ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, input.page), pageCount);
  const received = sql`extract(epoch from ${supplierInvoices.receivedAt})`;
  const order =
    input.view === 'review'
      ? [
          desc(awaitingDecision),
          sql`case when ${awaitingDecision} then -${received} else ${received} end`,
          desc(supplierInvoices.id),
        ]
      : [desc(supplierInvoices.receivedAt), desc(supplierInvoices.id)];
  const rows = await database
    .select({
      id: supplierInvoices.id,
      invoiceNumber: supplierInvoices.invoiceNumber,
      supplierName: organizations.name,
      supplierKind: organizations.kind,
      shipmentRef: shipments.ref,
      status: supplierInvoices.status,
      totalMinor: supplierInvoices.totalMinor,
      currency: supplierInvoices.currency,
      receivedAt: supplierInvoices.receivedAt,
      postingRef: supplierInvoices.postingRef,
      rejectedReason: supplierInvoices.rejectedReason,
    })
    .from(supplierInvoices)
    .leftJoin(organizations, supplierJoin)
    .leftJoin(shipments, shipmentJoin)
    .where(where)
    .orderBy(...order)
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const flagged = rows.filter((r) => r.status === 'flagged').map((r) => r.id);
  const [failed, decisions] =
    flagged.length === 0
      ? [[], []]
      : await Promise.all([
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
                inArray(checks.subjectId, flagged),
                eq(checks.result, 'fail'),
                eq(checks.status, 'open'),
              ),
            )
            .orderBy(asc(checks.createdAt)),
          database
            .select({
              id: approvals.id,
              subjectId: approvals.subjectId,
              status: approvals.status,
              note: approvals.decisionNote,
              decidedAt: approvals.decidedAt,
            })
            .from(approvals)
            .where(
              tenantWhere(
                scope,
                approvals.tenantId,
                eq(approvals.kind, 'post_supplier_invoice'),
                inArray(approvals.status, ['pending', 'rejected']),
                eq(approvals.subjectType, 'supplier_invoice'),
                inArray(approvals.subjectId, flagged),
              ),
            )
            .orderBy(desc(approvals.createdAt)),
        ]);
  return {
    rows: rows.map((r) => {
      const own = decisions.filter((d) => d.subjectId === r.id);
      const pending = own.find((d) => d.status === 'pending');
      const declined = pending ? undefined : own.find((d) => d.status === 'rejected' && d.decidedAt);
      return {
        ...r,
        totalMinor: r.totalMinor === null ? null : Number(r.totalMinor),
        failed: failed.filter((f) => f.invoiceId === r.id).map(({ invoiceId: _id, ...f }) => f),
        approvalId: pending?.id ?? null,
        declined: declined?.decidedAt ? { note: declined.note, at: declined.decidedAt } : null,
      };
    }),
    total,
    page,
    pageCount,
    pageSize,
  };
}

/** Each view's count under the filter: the total of the list its tab opens. */
export async function viewCounts(
  scope: TenantDb,
  filter: InvoiceFilter,
): Promise<Record<InvoiceView, number>> {
  const n = (view: InvoiceView) => sql<number>`count(*) filter (where ${viewCondition(view)})::int`;
  const [row] = await unwrap(scope)
    .select({ all: count(), review: n('review'), ready: n('ready'), posted: n('posted') })
    .from(supplierInvoices)
    .leftJoin(organizations, supplierJoin)
    .leftJoin(shipments, shipmentJoin)
    .where(tenantWhere(scope, supplierInvoices.tenantId, ...filterConditions(filter)));
  return {
    review: Number(row?.review ?? 0),
    ready: Number(row?.ready ?? 0),
    posted: Number(row?.posted ?? 0),
    all: row?.all ?? 0,
  };
}

/** Suppliers with at least one invoice, by name, for the list's supplier filter. */
export async function supplierOptions(scope: TenantDb): Promise<Array<{ id: string; name: string }>> {
  return unwrap(scope)
    .selectDistinct({ id: organizations.id, name: organizations.name })
    .from(supplierInvoices)
    .innerJoin(organizations, supplierJoin)
    .where(tenantWhere(scope, supplierInvoices.tenantId))
    .orderBy(organizations.name);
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
