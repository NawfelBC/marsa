import type { AnchorOffset } from '@marsa/core/anchor';
import {
  checkInvoice,
  invoiceStatus,
  type EarlierInvoice,
  type ExpectedCostLine,
  type InvoiceCheck,
  type InvoiceInput,
} from '@marsa/core/invoices';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { ALL_DEMO_ORGANIZATIONS } from './organizations';
import type { DemoDataset, SeedInvoice } from './types';

// The seeded invoices' checks, computed by the Accounts Payable Officer's engine from their numbers, so
// the demo shows exactly what a live run gives (INV-20931's AED 2,150 gap, INV-5521's missing TRN, the
// October history's 23 flags). Exact re-sends closed as duplicates (B33) have no checks.

export interface SeedInvoiceChecks {
  checks: InvoiceCheck[];
  /** The status the engine gives: what the seeded status must agree with (see `agrees`). */
  status: ReturnType<typeof invoiceStatus>;
}

/** Whether a seeded status is a later state of the status the engine gave when the invoice was checked. */
export function agrees(seeded: SeedInvoice['status'], engine: SeedInvoiceChecks['status']): boolean {
  if (engine === 'flagged') return seeded === 'flagged' || seeded === 'rejected';
  if (engine === 'ready_to_post') return ['ready_to_post', 'pending_approval', 'posted'].includes(seeded);
  return seeded === engine;
}

const orgs = new Map(ALL_DEMO_ORGANIZATIONS.map((o) => [o.key, o]));

function inputOf(inv: SeedInvoice, invoiceDate: string): InvoiceInput {
  const org = orgs.get(inv.supplier);
  return {
    supplier: { id: inv.supplier, country: org?.country ?? null, trn: org?.trn ?? null, usualCurrency: null },
    trn: inv.supplierTrn,
    invoiceNumber: inv.invoiceNumber,
    invoiceDate,
    currency: inv.currency,
    documentKind: 'invoice',
    lines: inv.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPriceMinor: l.unitPriceMinor,
      amountMinor: l.amountMinor,
      vatRate: l.vatRate,
      vatMinor: l.vatRate === null ? null : Math.round((l.amountMinor * l.vatRate) / 100),
      chargeCode: l.chargeCode,
    })),
    subtotalMinor: inv.subtotalMinor,
    vatMinor: inv.vatMinor,
    totalMinor: inv.totalMinor,
    fileSha256: null,
  };
}

/**
 * Checks every invoice still carrying checks, each against the same supplier's invoices dated on or
 * before it (what was on file when it arrived) and its quote's cost lines.
 */
export function invoiceChecks(
  data: Pick<DemoDataset, 'invoices' | 'quotes'>,
  dateOf: (offset: AnchorOffset) => string,
  rules: Rules = DEFAULT_RULES,
): Map<SeedInvoice, SeedInvoiceChecks> {
  const dates = new Map(data.invoices.map((i) => [i, dateOf(i.invoiceDate)]));
  const bySupplier = new Map<string, SeedInvoice[]>();
  for (const inv of data.invoices) {
    bySupplier.set(inv.supplier, [...(bySupplier.get(inv.supplier) ?? []), inv]);
  }
  const out = new Map<SeedInvoice, SeedInvoiceChecks>();
  for (const inv of data.invoices) {
    if (inv.status === 'duplicate') continue;
    const date = dates.get(inv)!;
    const earlier: EarlierInvoice[] = (bySupplier.get(inv.supplier) ?? [])
      .filter((o) => o !== inv && dates.get(o)! <= date)
      .map((o) => ({
        id: o.invoiceNumber,
        invoiceNumber: o.invoiceNumber,
        invoiceDate: dates.get(o)!,
        totalMinor: o.totalMinor,
        currency: o.currency,
        fileSha256: null,
      }));
    const quote = inv.quote ? data.quotes.find((q) => q.number === inv.quote) : undefined;
    const costLines = quote?.options[0]?.costLines;
    const expected = inv.expected ?? (Array.isArray(costLines) ? (costLines as ExpectedCostLine[]) : null);
    const input = inputOf(inv, date);
    const checks = checkInvoice({ invoice: input, earlier, expected, rules });
    out.set(inv, { checks, status: invoiceStatus(input, checks) });
  }
  return out;
}
