import { ok, err, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { FileStorage } from '../storage/types';
import type { AccountingAdapter, PostedBill, SupplierBill } from './types';

// The accounting export (02 §3.4 step 5): for tenants without a connected accounting system, every
// approved bill is appended to a monthly CSV the accounts team imports. Always available. Idempotent:
// a bill already in the file under its reference is not written again.

const HEADER =
  'reference,bill_number,vendor,vendor_trn,bill_date,due_date,currency,line,description,account,tax_code,quantity,rate,amount,total,type,note';

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const major = (minor: number) => (minor / 100).toFixed(2);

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

  async findBill(reference: string): Promise<Result<PostedBill | null, IntegrationError>> {
    const text = await this.read(this.fileKey());
    return ok(
      text.split('\n').some((l) => l.startsWith(`${cell(reference)},`))
        ? { postingRef: `${this.fileKey()}#${reference}` }
        : null,
    );
  }

  async postSupplierBill(bill: SupplierBill): Promise<Result<PostedBill, IntegrationError>> {
    if (bill.lines.length === 0)
      return err({ kind: 'rejected', message: 'The bill has no lines', retryable: false });
    const key = this.fileKey();
    const text = await this.read(key);
    const postingRef = `${key}#${bill.reference}`;
    if (text.split('\n').some((l) => l.startsWith(`${cell(bill.reference)},`))) return ok({ postingRef });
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
        major(bill.totalMinor),
        bill.isCreditNote ? 'credit_note' : 'bill',
        bill.note,
      ]
        .map(cell)
        .join(','),
    );
    await this.storage.put(key, new TextEncoder().encode(`${text}${rows.join('\n')}\n`), 'text/csv');
    return ok({ postingRef });
  }
}
