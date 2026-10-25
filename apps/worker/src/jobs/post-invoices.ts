import { createHash } from 'node:crypto';
import type { ApprovalPayload } from '@marsa/core/approval-kinds';
import { formatMoney } from '@marsa/core/format';
import type { Rules } from '@marsa/core/rules';
import { filesRepo, organizationsRepo, supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import type { AccountingAdapter, BillLine, FileStorage, SupplierBill } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { PermanentFailure } from './approval-execute';

// Posting an approved `post_supplier_invoice` (02 §3.4 step 5): each invoice becomes a bill (or a vendor
// credit) in the accounting system with the PDF attached, under a reference unique to the approval and
// the invoice, so a retry never posts twice. What is posted is what was decided:
// - the corrected total only when it is the total the arithmetic check computed, and then without a line
//   charged twice;
// - an invoice approved as it is, at its printed total (a difference line makes the lines add up to it).
// The lines and their VAT always add up to the posted total. Each invoice is posted on its own: one that
// cannot be posted fails the approval with its reason after the others went through, and a retry posts
// only what is left.

interface Problem {
  invoice: string;
  message: string;
  retryable: boolean;
}

/** A short, stable reference per approval and invoice (Zoho's reference field holds 50 characters). */
export function billReference(approvalId: string, invoiceId: string): string {
  return `marsa-${createHash('sha256').update(`${approvalId}:${invoiceId}`).digest('hex').slice(0, 24)}`;
}

export async function postInvoices(input: {
  scope: TenantDb;
  storage: FileStorage;
  adapter: AccountingAdapter;
  approvalId: string;
  payload: ApprovalPayload<'post_supplier_invoice'>;
  /** Zoho needs every charge code mapped to an account (and a tax code where VAT is charged). */
  requireMappings: boolean;
  chargeCodes: Rules['invoices']['chargeCodes'];
  now: () => Promise<Date>;
  log?: Logger;
}): Promise<{ posted: Array<{ invoiceId: string; postingRef: string }> }> {
  const { scope, payload } = input;
  const mappings = await supplierInvoicesRepo.accountMappings(scope);
  const posted: Array<{ invoiceId: string; postingRef: string }> = [];
  const problems: Problem[] = [];
  for (const invoiceId of payload.invoiceIds) {
    try {
      const ref = await postOne(input, invoiceId, mappings);
      posted.push({ invoiceId, postingRef: ref });
    } catch (e) {
      const invoice = await supplierInvoicesRepo.getInvoice(scope, invoiceId);
      problems.push({
        invoice: invoice?.invoiceNumber ?? 'An invoice',
        message: e instanceof Error ? e.message : String(e),
        retryable: !(e instanceof PermanentFailure),
      });
    }
  }
  if (problems.length > 0) {
    const reasons = problems
      .map((p) => (p.message.startsWith(p.invoice) ? p.message : `${p.invoice}: ${p.message}`))
      .join('; ');
    const text =
      payload.invoiceIds.length === 1
        ? reasons
        : `${posted.length} of ${payload.invoiceIds.length} posted. ${reasons}`;
    // A busy accounting system is tried again (the posted ones are skipped); a problem a person must fix
    // fails the approval with every reason at once.
    throw problems.some((p) => p.retryable) ? new Error(text) : new PermanentFailure(text);
  }
  return { posted };
}

async function postOne(
  input: Parameters<typeof postInvoices>[0],
  invoiceId: string,
  mappings: Map<string, { accountCode: string; taxCode: string | null }>,
): Promise<string> {
  const { scope, adapter, payload } = input;
  const invoice = await supplierInvoicesRepo.getInvoice(scope, invoiceId);
  if (!invoice) throw new PermanentFailure('An invoice in this approval no longer exists');
  if (invoice.status === 'posted' && invoice.postingRef) return invoice.postingRef;
  const number = invoice.invoiceNumber ?? 'An invoice';
  if (invoice.status === 'rejected' || invoice.status === 'duplicate') {
    throw new PermanentFailure(`${number} is ${invoice.status}: remove it from the approval`);
  }
  if (!invoice.invoiceNumber)
    throw new PermanentFailure('An invoice has no number: ask the supplier for one');
  if (!invoice.supplierId) throw new PermanentFailure(`${number}: match the supplier before posting`);
  const currency = invoice.currency;
  const printed = Number(invoice.totalMinor ?? 0);
  const arithmetic = (await supplierInvoicesRepo.checksOf(scope, invoiceId)).find(
    (c) => c.kind === 'invoice_arithmetic',
  );
  const correction = payload.corrections.find((c) => c.invoiceId === invoiceId);
  const fmt = (minor: number) => formatMoney(minor, currency, { decimals: 'always' });

  let rows = invoice.lines.map((l) => ({
    description: l.description,
    chargeCode: l.chargeCode ?? null,
    // A lump-sum line (no quantity or rate printed) posts as 1 × its amount.
    quantity: l.qty ?? 1,
    rateMinor: l.unitPriceMinor ?? l.amountMinor,
    amountMinor: l.amountMinor,
    vatMinor: l.vatMinor ?? 0,
  }));
  // VAT printed only in the total is carried by the first standard-rated line, so the lines add up.
  const standard = new Set(input.chargeCodes.filter((c) => c.vatCategory === 'standard').map((c) => c.code));
  const lineVat = rows.reduce((s, r) => s + r.vatMinor, 0);
  const invoiceVat = Number(invoice.vatMinor ?? 0);
  if (lineVat === 0 && invoiceVat !== 0 && rows.length > 0) {
    const at = Math.max(
      0,
      rows.findIndex((r) => r.chargeCode !== null && standard.has(r.chargeCode)),
    );
    rows[at] = { ...rows[at]!, vatMinor: invoiceVat };
  }

  let totalMinor = printed;
  let note: string | null = null;
  if (correction) {
    const correct = arithmetic?.details.correctTotalMinor;
    if (typeof correct !== 'number' || correct !== correction.totalMinor) {
      throw new PermanentFailure('The corrected total must be the total of the lines and VAT');
    }
    // The repeated line is not paid: it leaves the bill with its VAT.
    const twice = arithmetic?.details.duplicateLine;
    if (typeof twice === 'string') {
      const first = rows.findIndex((r) => r.description === twice);
      const again = rows.findIndex(
        (r, i) => i > first && r.description === twice && r.amountMinor === rows[first]!.amountMinor,
      );
      if (again >= 0) rows = rows.filter((_, i) => i !== again);
    }
    totalMinor = correct;
    note = `Corrected from ${fmt(printed)} to ${fmt(correct)}: ${correction.note}`;
  }
  const sum = rows.reduce((s, r) => s + r.amountMinor + r.vatMinor, 0);
  if (sum !== totalMinor) {
    // Approved as it is: the bill is for the printed total, the difference on a line of its own.
    rows.push({
      description: `Difference to the invoice total (${fmt(totalMinor)})`,
      chargeCode: rows[0]?.chargeCode ?? null,
      quantity: 1,
      rateMinor: totalMinor - sum,
      amountMinor: totalMinor - sum,
      vatMinor: 0,
    });
  }

  const missing = new Set<string>();
  const lines: BillLine[] = rows.map((r) => {
    const code = r.chargeCode ?? 'UNMAPPED';
    const mapping = mappings.get(code);
    if (!mapping) missing.add(`${code} (account)`);
    else if (r.vatMinor !== 0 && standard.has(code) && !mapping.taxCode) missing.add(`${code} (tax code)`);
    return {
      description: r.description,
      accountCode: mapping?.accountCode ?? code,
      taxCode: mapping?.taxCode ?? null,
      quantity: r.quantity,
      rateMinor: r.rateMinor,
      amountMinor: r.amountMinor,
      vatMinor: r.vatMinor,
    };
  });
  if (input.requireMappings && missing.size > 0) {
    throw new PermanentFailure(
      `${number}: map ${[...missing].join(', ')} in Settings › Invoices before posting`,
    );
  }
  const supplier = await organizationsRepo.getOrganization(scope, invoice.supplierId);
  if (!supplier) throw new PermanentFailure(`${number}: the supplier no longer exists`);
  const file = invoice.fileId ? await filesRepo.getFile(scope, invoice.fileId) : null;
  const bill: SupplierBill = {
    reference: billReference(input.approvalId, invoiceId),
    vendor: { name: supplier.name, trn: invoice.supplierTrn, email: supplier.emails?.[0] ?? null },
    billNumber: invoice.invoiceNumber,
    billDate: invoice.invoiceDate ?? (await input.now()).toISOString().slice(0, 10),
    dueDate: invoice.dueDate,
    currency,
    lines,
    totalMinor,
    isCreditNote: invoice.isCreditNote,
    note,
    attachment: file
      ? {
          filename: file.filename,
          contentType: file.mimeType,
          bytes: async () => (await input.storage.get(file.storageKey))?.bytes ?? new Uint8Array(),
        }
      : null,
  };
  const result = await adapter.postSupplierBill(bill);
  if (!result.ok) {
    const message = `${number}: ${result.error.message}`;
    throw result.error.retryable ? new Error(message) : new PermanentFailure(message);
  }
  const shown = result.value.postedTotalMinor;
  const differs = typeof shown === 'number' && shown !== totalMinor;
  if (differs) {
    input.log?.warn({ event: 'invoice.posted_total_differs', invoiceId, shown, approved: totalMinor });
  }
  await supplierInvoicesRepo.markPosted(scope, {
    invoiceId,
    postingRef: result.value.postingRef,
    now: await input.now(),
    corrected: note !== null,
    summary: `Posted ${supplier.name} ${number} to ${adapter.label}${note ? ' with the corrected total' : ''}${
      differs
        ? `: ${adapter.label} shows ${fmt(shown)} instead of ${fmt(totalMinor)}, check the tax codes`
        : ''
    }`,
  });
  return result.value.postingRef;
}
