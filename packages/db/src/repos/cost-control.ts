import { DEMO_WITHDRAWN_NOTE, type MoneyReview } from '@marsa/core/cost-control';
import { and, desc, eq, gte, inArray, isNotNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  checks,
  customerInvoices,
  organizations,
  quotes,
  shipmentEvents,
  shipmentFinancials,
  shipments,
  supplierInvoices,
  type SupplierInvoiceLine,
} from '../schema';

// The Cost Controller's data (02 §3.10): which shipments to look at, what each cost (supplier invoice
// lines) and was billed (customer invoice lines), the quote it was sold on, and the stored result:
// `shipment_financials` and the `unbilled_cost` / `margin_floor` checks.

/** Costs counted: every supplier invoice for the shipment except rejected ones and duplicates. */
const COUNTED_COSTS = ['rejected', 'duplicate'] as const;

/** The findings a money review writes on a shipment (and replaces when it runs again). */
const MONEY_CHECKS: Array<'unbilled_cost' | 'margin_floor' | 'invoice_vs_expected_cost'> = [
  'unbilled_cost',
  'margin_floor',
  'invoice_vs_expected_cost',
];

/**
 * Shipments to look at (02 §3.10 trigger): delivered or closed in the last 30 days, and any shipment
 * whose supplier or customer invoices changed since its money was last computed.
 */
export async function shipmentsToReview(
  scope: TenantDb,
  now: Date,
): Promise<Array<{ id: string; ref: string }>> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const recent = await unwrap(scope)
    .select({ id: shipments.id, ref: shipments.ref })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        inArray(shipments.stage, ['delivered', 'closed']),
        or(gte(shipments.closedAt, since), gte(shipments.ata, since), gte(shipments.updatedAt, since)),
      ),
    );
  const changed = await unwrap(scope)
    .select({ id: shipments.id, ref: shipments.ref })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        sql`(
          exists (select 1 from supplier_invoices si where si.tenant_id = ${shipments.tenantId} and si.shipment_id = ${shipments.id}
            and si.updated_at > coalesce((select f.computed_at from shipment_financials f where f.tenant_id = ${shipments.tenantId} and f.shipment_id = ${shipments.id}), '-infinity'::timestamptz))
          or exists (select 1 from customer_invoices ci where ci.tenant_id = ${shipments.tenantId} and ci.shipment_id = ${shipments.id}
            and ci.updated_at > coalesce((select f.computed_at from shipment_financials f where f.tenant_id = ${shipments.tenantId} and f.shipment_id = ${shipments.id}), '-infinity'::timestamptz))
        )`,
      ),
    );
  const seen = new Map<string, { id: string; ref: string }>();
  for (const s of [...recent, ...changed]) seen.set(s.id, s);
  return [...seen.values()];
}

export interface BilledLine {
  description: string;
  chargeCode: string | null;
  amountMinor: number;
}

/** Customer invoice lines as stored (synced or seeded): description, optional code, amount. */
function billedLines(lines: Array<Record<string, unknown>>): BilledLine[] {
  return lines
    .filter((l) => typeof l.amountMinor === 'number')
    .map((l) => ({
      description: typeof l.description === 'string' ? l.description : '',
      chargeCode: typeof l.chargeCode === 'string' ? l.chargeCode : null,
      amountMinor: l.amountMinor as number,
    }));
}

/** Everything one shipment's money review reads (02 §3.10 step 1). */
export async function moneyInputs(scope: TenantDb, shipmentId: string) {
  const db = unwrap(scope);
  const [shipment] = await db
    .select({
      id: shipments.id,
      ref: shipments.ref,
      stage: shipments.stage,
      mode: shipments.mode,
      customerId: shipments.customerId,
      customerName: organizations.name,
      originCode: shipments.originCode,
      destinationCode: shipments.destinationCode,
      quoteId: shipments.quoteId,
      ata: shipments.ata,
      closedAt: shipments.closedAt,
    })
    .from(shipments)
    .leftJoin(
      organizations,
      and(eq(organizations.id, shipments.customerId), eq(organizations.tenantId, shipments.tenantId)),
    )
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.id, shipmentId)))
    .limit(1);
  if (!shipment) return null;
  const [delivered] = await db
    .select({ at: shipmentEvents.occurredAt })
    .from(shipmentEvents)
    .where(
      tenantWhere(
        scope,
        shipmentEvents.tenantId,
        eq(shipmentEvents.shipmentId, shipmentId),
        eq(shipmentEvents.kind, 'stage_changed'),
        eq(shipmentEvents.toStage, 'delivered'),
      ),
    )
    .orderBy(desc(shipmentEvents.occurredAt))
    .limit(1);
  const costs = await db
    .select({
      id: supplierInvoices.id,
      number: supplierInvoices.invoiceNumber,
      supplierId: supplierInvoices.supplierId,
      documentKind: supplierInvoices.documentKind,
      currency: supplierInvoices.currency,
      lines: supplierInvoices.lines,
    })
    .from(supplierInvoices)
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        eq(supplierInvoices.shipmentId, shipmentId),
        notInArray(supplierInvoices.status, [...COUNTED_COSTS]),
      ),
    );
  const billed = await db
    .select({
      id: customerInvoices.id,
      number: customerInvoices.number,
      customerId: customerInvoices.customerId,
      status: customerInvoices.status,
      currency: customerInvoices.currency,
      lines: customerInvoices.lines,
    })
    .from(customerInvoices)
    .where(
      tenantWhere(
        scope,
        customerInvoices.tenantId,
        eq(customerInvoices.shipmentId, shipmentId),
        sql`${customerInvoices.status} <> 'written_off'`,
      ),
    );
  const [quote] = await db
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
        shipment.quoteId
          ? or(eq(quotes.id, shipment.quoteId), eq(quotes.shipmentId, shipmentId))
          : eq(quotes.shipmentId, shipmentId),
      ),
    )
    .orderBy(desc(sql`${quotes.status} = 'won'`), desc(quotes.createdAt))
    .limit(1);
  return {
    shipment,
    deliveredAt: delivered?.at ?? null,
    costs: costs.map((c) => ({ ...c, lines: c.lines as SupplierInvoiceLine[] })),
    billed: billed.map((b) => ({ ...b, lines: billedLines(b.lines) })),
    quote: quote ? { ...quote, option: quote.options[quote.selected ?? 0] ?? null } : null,
  };
}

export type MoneyInputs = NonNullable<Awaited<ReturnType<typeof moneyInputs>>>;

/**
 * The review stored (02 §3.10 step 3): financials replaced, and the shipment's open `unbilled_cost` /
 * `margin_floor` checks replaced by the new findings (resolved ones are kept).
 */
export async function saveMoneyReview(
  scope: TenantDb,
  input: { shipmentId: string; review: MoneyReview; floorPercent: number; now: Date },
): Promise<void> {
  const { review, now } = input;
  await inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    const values = {
      currency: review.currency,
      costTotalMinor: review.costTotalMinor,
      billedTotalMinor: review.billedTotalMinor,
      marginMinor: review.marginMinor,
      markupPercent: review.markupPercent,
      grossMarginPercent: review.grossMarginPercent,
      unbilledItems: review.unbilled.map((u) => ({ ...u })),
      computedAt: now,
    };
    await db
      .insert(shipmentFinancials)
      .values({ tenantId: tx.tenantId, shipmentId: input.shipmentId, ...values })
      .onConflictDoUpdate({
        target: [shipmentFinancials.tenantId, shipmentFinancials.shipmentId],
        set: values,
      });
    await db
      .delete(checks)
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.subjectType, 'shipment'),
          eq(checks.subjectId, input.shipmentId),
          inArray(checks.kind, MONEY_CHECKS),
          eq(checks.status, 'open'),
        ),
      );
    const rows = [
      ...review.unbilled.map((u) => ({
        tenantId: tx.tenantId,
        kind: 'unbilled_cost' as const,
        subjectType: 'shipment' as const,
        subjectId: input.shipmentId,
        field: u.chargeCode,
        result: 'warn' as const,
        severity: 'warn' as const,
        message: `${u.description} is a cost on this shipment and was never billed`,
        details: { ...u, currency: review.currency },
        createdAt: now,
      })),
      // A charge above the quoted cost line (02 §3.10 step 3: "above quote").
      ...review.aboveQuote.map((q) => ({
        tenantId: tx.tenantId,
        kind: 'invoice_vs_expected_cost' as const,
        subjectType: 'shipment' as const,
        subjectId: input.shipmentId,
        field: q.chargeCode,
        result: 'warn' as const,
        severity: 'warn' as const,
        message: `${q.chargeCode} cost more than quoted`,
        details: { ...q, currency: review.currency },
        createdAt: now,
      })),
      ...(review.belowFloor
        ? [
            {
              tenantId: tx.tenantId,
              kind: 'margin_floor' as const,
              subjectType: 'shipment' as const,
              subjectId: input.shipmentId,
              field: 'markup_percent',
              result: 'warn' as const,
              severity: 'warn' as const,
              message: `Margin ${review.markupPercent ?? 0}% is below the ${input.floorPercent}% floor`,
              details: {
                markupPercent: review.markupPercent,
                floorPercent: input.floorPercent,
                marginMinor: review.marginMinor,
              },
              createdAt: now,
            },
          ]
        : []),
    ];
    if (rows.length) await db.insert(checks).values(rows);
  });
}

/** A shipment's stored money and its open findings (the shipment page's "Money on this shipment"). */
export async function shipmentMoney(scope: TenantDb, shipmentId: string) {
  const [financials] = await unwrap(scope)
    .select()
    .from(shipmentFinancials)
    .where(tenantWhere(scope, shipmentFinancials.tenantId, eq(shipmentFinancials.shipmentId, shipmentId)))
    .limit(1);
  const findings = await unwrap(scope)
    .select({
      id: checks.id,
      kind: checks.kind,
      message: checks.message,
      details: checks.details,
      approvalId: checks.approvalId,
    })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'shipment'),
        eq(checks.subjectId, shipmentId),
        inArray(checks.kind, MONEY_CHECKS),
        eq(checks.status, 'open'),
        isNotNull(checks.id),
      ),
    );
  return { financials: financials ?? null, findings };
}

/** Billed in a period from unbilled-cost approvals: the report's "AED x unbilled costs recovered". */
export async function unbilledRecovered(scope: TenantDb, since: Date, until?: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`coalesce(sum(${approvals.amountMinor}), 0)::bigint` })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'bill_unbilled_cost'),
        eq(approvals.status, 'executed'),
        gte(approvals.decidedAt, since),
        until ? lt(approvals.decidedAt, until) : undefined,
      ),
    );
  return Number(row?.n ?? 0);
}

/** What a billing instruction names: the customer, the shipment and the customer's invoice number. */
export async function billingContext(
  scope: TenantDb,
  input: { shipmentId: string; customerInvoiceId: string | null },
) {
  const [row] = await unwrap(scope)
    .select({ shipmentRef: shipments.ref, customerName: organizations.name })
    .from(shipments)
    .leftJoin(
      organizations,
      and(eq(organizations.id, shipments.customerId), eq(organizations.tenantId, shipments.tenantId)),
    )
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.id, input.shipmentId)))
    .limit(1);
  if (!row) return null;
  const [invoice] = input.customerInvoiceId
    ? await unwrap(scope)
        .select({ number: customerInvoices.number })
        .from(customerInvoices)
        .where(
          tenantWhere(scope, customerInvoices.tenantId, eq(customerInvoices.id, input.customerInvoiceId)),
        )
        .limit(1)
    : [];
  return {
    shipmentRef: row.shipmentRef,
    customerName: row.customerName,
    customerInvoiceNumber: invoice?.number ?? null,
  };
}

/**
 * What became of each charge's billing proposal on a shipment (the latest per charge code): executed
 * means billed; rejected means a person chose not to bill it; waiting means not again. A proposal the
 * demo's "Back to Growth" withdrew counts as never made.
 */
export async function billingDecisions(scope: TenantDb, shipmentId: string) {
  const rows = await unwrap(scope)
    .select({
      key: approvals.idempotencyKey,
      status: approvals.status,
      amountMinor: approvals.amountMinor,
      currency: approvals.currency,
      decisionNote: approvals.decisionNote,
      createdAt: approvals.createdAt,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.kind, 'bill_unbilled_cost'),
        sql`${approvals.idempotencyKey} like ${`bill_unbilled_cost:${shipmentId}:%`}`,
      ),
    )
    .orderBy(desc(approvals.createdAt));
  const out = new Map<string, { status: string; amountMinor: number; currency: string | null }>();
  for (const r of rows) {
    if (r.status === 'cancelled' && r.decisionNote === DEMO_WITHDRAWN_NOTE) continue;
    const code = r.key.slice(`bill_unbilled_cost:${shipmentId}:`.length);
    if (!out.has(code))
      out.set(code, { status: r.status, amountMinor: Number(r.amountMinor ?? 0), currency: r.currency });
  }
  return out;
}
