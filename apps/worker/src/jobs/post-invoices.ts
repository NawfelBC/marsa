import type { ApprovalPayload } from '@marsa/core/approval-kinds';
import { formatMoney } from '@marsa/core/format';
import { filesRepo, organizationsRepo, supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import type { AccountingAdapter, FileStorage, SupplierBill } from '@marsa/integrations';
import { PermanentFailure } from './approval-execute';

// Posting an approved `post_supplier_invoice` (02 §3.4 step 5): each invoice becomes a bill (or a vendor
// credit) in the accounting system, with the PDF attached, under a reference unique to the approval and
// the invoice, so a retry never posts twice. A corrected total is accepted only when it is the total the
// arithmetic check computed. One audit entry per invoice.

export async function postInvoices(input: {
  scope: TenantDb;
  storage: FileStorage;
  adapter: AccountingAdapter;
  approvalId: string;
  payload: ApprovalPayload<'post_supplier_invoice'>;
  /** Zoho needs every charge code mapped to an account; the export and the demo use the code itself. */
  requireMappings: boolean;
  now: () => Promise<Date>;
}): Promise<{ posted: Array<{ invoiceId: string; postingRef: string }> }> {
  const { scope, adapter, payload } = input;
  const mappings = await supplierInvoicesRepo.accountMappings(scope);
  const posted: Array<{ invoiceId: string; postingRef: string }> = [];
  for (const invoiceId of payload.invoiceIds) {
    const invoice = await supplierInvoicesRepo.getInvoice(scope, invoiceId);
    if (!invoice) throw new PermanentFailure('An invoice in this approval no longer exists');
    if (invoice.status === 'posted' && invoice.postingRef) {
      posted.push({ invoiceId, postingRef: invoice.postingRef });
      continue;
    }
    if (invoice.status === 'rejected' || invoice.status === 'duplicate') {
      throw new PermanentFailure(
        `${invoice.invoiceNumber ?? 'An invoice'} is ${invoice.status}: remove it from the approval`,
      );
    }
    const correction = payload.corrections.find((c) => c.invoiceId === invoiceId);
    let totalMinor = Number(invoice.totalMinor ?? 0);
    let note: string | null = null;
    if (correction) {
      const arithmetic = (await supplierInvoicesRepo.checksOf(scope, invoiceId)).find(
        (c) => c.kind === 'invoice_arithmetic',
      );
      const correct = arithmetic?.details.correctTotalMinor;
      if (typeof correct !== 'number' || correct !== correction.totalMinor) {
        throw new PermanentFailure('The corrected total must be the total of the lines and VAT');
      }
      totalMinor = correct;
      note = `Corrected from ${formatMoney(Number(invoice.totalMinor ?? 0), invoice.currency, { decimals: 'always' })} to ${formatMoney(correct, invoice.currency, { decimals: 'always' })}: ${correction.note}`;
    }
    const unmapped = new Set<string>();
    const lines = invoice.lines.map((l) => {
      const code = l.chargeCode ?? 'UNMAPPED';
      const mapping = mappings.get(code);
      if (!mapping) unmapped.add(code);
      return {
        description: l.description,
        accountCode: mapping?.accountCode ?? code,
        taxCode: mapping?.taxCode ?? null,
        quantity: l.qty,
        rateMinor: l.unitPriceMinor,
        amountMinor: l.amountMinor,
      };
    });
    if (input.requireMappings && unmapped.size > 0) {
      throw new PermanentFailure(
        `Map ${[...unmapped].join(', ')} to an account in Settings › Invoices before posting`,
      );
    }
    const supplier = invoice.supplierId
      ? await organizationsRepo.getOrganization(scope, invoice.supplierId)
      : null;
    const file = invoice.fileId ? await filesRepo.getFile(scope, invoice.fileId) : null;
    const bill: SupplierBill = {
      reference: `marsa:${input.approvalId}:${invoiceId}`,
      vendor: {
        name: supplier?.name ?? 'Unknown supplier',
        trn: invoice.supplierTrn,
        email: supplier?.emails?.[0] ?? null,
      },
      billNumber: invoice.invoiceNumber ?? invoiceId.slice(0, 8),
      billDate: invoice.invoiceDate ?? (await input.now()).toISOString().slice(0, 10),
      dueDate: invoice.dueDate,
      currency: invoice.currency,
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
      const message = `${invoice.invoiceNumber ?? 'Invoice'}: ${result.error.message}`;
      throw result.error.retryable ? new Error(message) : new PermanentFailure(message);
    }
    await supplierInvoicesRepo.markPosted(scope, {
      invoiceId,
      postingRef: result.value.postingRef,
      now: await input.now(),
      summary: `Posted ${supplier?.name ?? 'a supplier'} ${invoice.invoiceNumber ?? ''} to ${adapter.label}${note ? ' with the corrected total' : ''}`,
    });
    posted.push({ invoiceId, postingRef: result.value.postingRef });
  }
  return { posted };
}
