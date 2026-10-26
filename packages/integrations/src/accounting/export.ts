import { formatAmount } from '@marsa/core/format';
import { ok, err, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { FileStorage } from '../storage/types';
import type { AccountingAdapter, PostedBill, ReceivableBalance, SupplierBill } from './types';

// The accounting export (02 §3.4 step 5): for tenants without a connected accounting system, every
// approved bill is appended to a monthly CSV the accounts team imports. Always available. Idempotent:
// a bill already in the file under its reference is not written again.

const HEADER =
  'reference,bill_number,vendor,vendor_trn,bill_date,due_date,currency,line,description,account,tax_code,quantity,rate,amount,vat,total,type,note';

/**
 * A CSV cell. Text from supplier PDFs never starts a formula when the file is opened in Excel (a leading
 * = + - @ is prefixed with an apostrophe); quotes, commas and line breaks are quoted.
 */
export const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export class ExportAccountingAdapter implements AccountingAdapter {
  readonly adapter = 'accounting/export';
  readonly label = 'Excel export';

  constructor(
    private readonly storage: FileStorage,
    private readonly tenantId: string,
    private readonly now: () => Date,
  ) {}

  /** `exports/{tenant}/supplier-bills-2026-10.csv`: one file a month. */
  fileKey(at: Date = this.now()) {
    return `exports/${this.tenantId}/supplier-bills-${at.toISOString().slice(0, 7)}.csv`;
  }

  private async read(key: string): Promise<string> {
    const stored = await this.storage.get(key);
    return stored ? new TextDecoder().decode(stored.bytes) : `${HEADER}\n`;
  }

  /** This month's file and last month's: a retry just after the month turns still finds the bill. */
  async findBill(reference: string): Promise<Result<PostedBill | null, IntegrationError>> {
    const now = this.now();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    for (const key of [this.fileKey(now), this.fileKey(lastMonth)]) {
      const text = await this.read(key);
      if (text.split('\n').some((l) => l.startsWith(`${cell(reference)},`))) {
        return ok({ postingRef: `${key}#${reference}` });
      }
    }
    return ok(null);
  }

  /** A file holds no receivables: Marsa's own records (synced or imported) stand. */
  async invoiceBalances(): Promise<Result<ReceivableBalance[] | null, IntegrationError>> {
    return ok(null);
  }

  async postSupplierBill(bill: SupplierBill): Promise<Result<PostedBill, IntegrationError>> {
    if (bill.lines.length === 0)
      return err({ kind: 'rejected', message: 'The bill has no lines', retryable: false });
    const already = await this.findBill(bill.reference);
    if (already.ok && already.value) return ok(already.value);
    const key = this.fileKey();
    const text = await this.read(key);
    const postingRef = `${key}#${bill.reference}`;
    const major = (minor: number) =>
      formatAmount(minor, bill.currency, { decimals: 'always' }).replace(/,/g, '');
    const rows = bill.lines.map((l, i) =>
      [
        bill.reference,
        bill.billNumber,
        bill.vendor.name,
        bill.vendor.trn,
        bill.billDate,
        bill.dueDate,
        bill.currency,
        i + 1,
        l.description,
        l.accountCode,
        l.taxCode,
        l.quantity,
        major(l.rateMinor),
        major(l.amountMinor),
        major(l.vatMinor),
        major(bill.totalMinor),
        bill.isCreditNote ? 'credit_note' : 'bill',
        bill.note,
      ]
        .map(cell)
        .join(','),
    );
    await this.storage.put(key, new TextEncoder().encode(`${text}${rows.join('\n')}\n`), 'text/csv');
    return ok({ postingRef, postedTotalMinor: bill.totalMinor });
  }
}

const BILLING_HEADER =
  'reference,date,customer,shipment,customer_invoice,charge_code,description,amount,currency,approved_by';

export interface BillingInstruction {
  /** The approval's idempotency key: a retry never writes the line twice. */
  reference: string;
  date: string;
  customer: string;
  shipmentRef: string;
  customerInvoiceNumber: string | null;
  chargeCode: string;
  description: string;
  amountMinor: number;
  currency: string;
  approvedBy: string | null;
}

/**
 * Unbilled costs approved for billing (02 §3.10 step 4): appended to a monthly CSV the accounts team
 * adds to the customer's invoice (`exports/{tenant}/customer-billing-2026-10.csv`). Idempotent by
 * reference. Used whatever accounting system is connected: v1 does not edit draft invoices in it.
 */
export class BillingInstructionExport {
  constructor(
    private readonly storage: FileStorage,
    private readonly tenantId: string,
    private readonly now: () => Date,
  ) {}

  fileKey(at: Date = this.now()) {
    return `exports/${this.tenantId}/customer-billing-${at.toISOString().slice(0, 7)}.csv`;
  }

  async append(i: BillingInstruction): Promise<Result<{ postingRef: string }, IntegrationError>> {
    const key = this.fileKey();
    const stored = await this.storage.get(key);
    const text = stored ? new TextDecoder().decode(stored.bytes) : `${BILLING_HEADER}\n`;
    const postingRef = `${key}#${i.reference}`;
    if (text.split('\n').some((l) => l.startsWith(`${cell(i.reference)},`))) return ok({ postingRef });
    const amount = formatAmount(i.amountMinor, i.currency, { decimals: 'always' }).replace(/,/g, '');
    const row = [
      i.reference,
      i.date,
      i.customer,
      i.shipmentRef,
      i.customerInvoiceNumber,
      i.chargeCode,
      i.description,
      amount,
      i.currency,
      i.approvedBy,
    ]
      .map(cell)
      .join(',');
    try {
      await this.storage.put(key, new TextEncoder().encode(`${text}${row}\n`), 'text/csv');
      return ok({ postingRef });
    } catch (e) {
      return err({
        kind: 'unavailable',
        message: e instanceof Error ? e.message : 'export failed',
        retryable: true,
      });
    }
  }
}
