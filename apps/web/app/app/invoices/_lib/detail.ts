import 'server-only';
import { formatAmount, formatMoney } from '@marsa/core/format';
import { agoLabel, clockTime, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import {
  checkLines,
  correctedTotal,
  duplicateRef,
  headlineOf,
  lineRows,
  numberSource,
  totalsOf,
  unbilledHint,
  type CheckRow,
} from './view';

// One supplier invoice as its page shows it (02 §2.8, design/screens/InvoiceDetail): what the checks
// found, its lines against the quote, the totals code computed, the email to the supplier and the
// unbilled cost. Every amount comes from code; the AI only read the invoice.

export type InvoiceDetail = NonNullable<Awaited<ReturnType<typeof loadDetail>>>;

export async function loadDetail(
  scope: TenantDb,
  input: { id: string; rules: Rules; now: Date; timeZone: string },
) {
  const invoice = await supplierInvoicesRepo.getInvoice(scope, input.id);
  if (!invoice) return null;
  const [rows, context, source, approval, query] = await Promise.all([
    supplierInvoicesRepo.checksOf(scope, invoice.id),
    supplierInvoicesRepo.detailContext(scope, invoice.id),
    supplierInvoicesRepo.sourceOf(scope, invoice.id),
    supplierInvoicesRepo.pendingPostingApproval(scope, invoice.id),
    supplierInvoicesRepo.supplierQuery(scope, invoice.id),
  ]);
  const tz = input.timeZone;
  const base = input.rules.invoices.fx.base;
  const checks: CheckRow[] = rows.map((r) => ({
    kind: r.kind,
    result: r.result,
    message: r.message,
    details: r.details,
  }));
  const lines = invoice.lines.map((l) => ({
    description: l.description,
    qty: l.qty,
    unit: l.unit ?? null,
    unitPriceMinor: l.unitPriceMinor,
    amountMinor: l.amountMinor,
    chargeCode: l.chargeCode ?? null,
  }));
  const totalMinor = invoice.totalMinor === null ? null : Number(invoice.totalMinor);
  const vatMinor = invoice.vatMinor === null ? null : Number(invoice.vatMinor);
  const currency = invoice.currency;
  const receivedAt = invoice.receivedAt ?? invoice.createdAt;
  const today = localDateString(receivedAt, tz) === localDateString(input.now, tz);
  // Invoices arrive by email unless someone uploaded the file (or it came over WhatsApp).
  const channel =
    source?.fileSource === 'upload'
      ? 'uploaded'
      : source?.fileSource === 'whatsapp'
        ? 'by WhatsApp'
        : 'by email';
  const corrected = correctedTotal(checks, totalMinor);
  const money = (minor: number) => formatMoney(minor, currency, { decimals: 'always' });
  const failed = checks.filter((c) => c.result === 'fail');
  const customerName = context?.customerName ? displayOrganizationName(context.customerName) : null;
  const hint = unbilledHint(lines, checks, currency, customerName);
  // The unbilled line's charge code: the Cost Controller's decision to bill it, when one waits (D31).
  const expected = checks.find((c) => c.kind === 'invoice_vs_expected_cost');
  const unbilledIndex = Array.isArray(expected?.details.unbilled)
    ? (expected.details.unbilled as Array<{ index: number }>)[0]?.index
    : undefined;
  const unbilledCode = unbilledIndex === undefined ? null : (lines[unbilledIndex]?.chargeCode ?? null);
  const billing =
    hint && invoice.shipmentId && unbilledCode
      ? await supplierInvoicesRepo.pendingBilling(scope, {
          shipmentId: invoice.shipmentId,
          chargeCode: unbilledCode,
        })
      : null;
  return {
    id: invoice.id,
    supplier: context?.supplierName ? displayOrganizationName(context.supplierName) : 'Unknown supplier',
    number: invoice.invoiceNumber ?? 'No number',
    status: invoice.status,
    currency,
    headline: failed.length > 0 ? headlineOf(failed, currency, base) : null,
    failedMessages: failed.map((c) => c.message),
    /** The figure the phone sets off in the heading ("AED 2,150" in "Total is AED 2,150 above its lines"). */
    headlineFigure:
      corrected !== null && totalMinor !== null
        ? formatMoney(Math.abs(totalMinor - corrected), currency)
        : null,
    checked: invoice.checkedAt
      ? localDateString(invoice.checkedAt, tz) === localDateString(input.now, tz)
        ? agoLabel(invoice.checkedAt, input.now)
        : shortDate(invoice.checkedAt, tz)
      : null,
    received: `Received ${today ? `today ${clockTime(receivedAt, tz)}` : shortDate(receivedAt, tz)} ${channel}`,
    receivedAt,
    shipmentRef: context?.shipmentRef ?? null,
    customerName,
    quoteNumber: context?.quoteNumber ?? null,
    due: invoice.dueDate ? shortDate(new Date(`${invoice.dueDate}T12:00:00Z`), tz) : null,
    checks: checkLines(checks, input.rules.invoices.vatRatePercent),
    /** The earlier invoice this one may duplicate: its number links to it in the heading and the checks. */
    duplicateOf: duplicateRef(checks),
    lines: lineRows(lines, checks, currency, base),
    compared: checks.some((c) => c.kind === 'invoice_vs_expected_cost'),
    totals: totalsOf(lines, checks, currency, vatMinor, totalMinor),
    difference:
      corrected !== null && totalMinor !== null
        ? `${totalMinor > corrected ? '+' : '−'}${formatAmount(Math.abs(totalMinor - corrected), currency, { decimals: 'always' })}`
        : null,
    corrected:
      corrected !== null && totalMinor !== null ? { from: money(totalMinor), to: money(corrected) } : null,
    hint,
    billingApprovalId: billing?.id ?? null,
    source: numberSource(
      invoice.extracted,
      { lines, currency, vatMinor, totalMinor },
      failed.some((c) => c.kind === 'invoice_arithmetic'),
    ),
    fileId: source?.fileId ?? null,
    approval: approval ? { id: approval.id, batch: approval.batch } : null,
    query,
    postingRef: invoice.postingRef,
    rejectedReason: invoice.rejectedReason,
    vatRate: input.rules.invoices.vatRatePercent,
  };
}
