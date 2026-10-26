import type { Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';

// Posting supplier bills (02 §3.4 step 5, 04 §8): what the approval executor hands an accounting
// adapter. The reference is the approval's idempotency key for the invoice, so a retry after a lost
// response finds the bill instead of creating a second one.

export interface BillLine {
  description: string;
  /** The account in the accounting system (charge code → account mapping, Settings › Invoices). */
  accountCode: string;
  taxCode: string | null;
  quantity: number;
  rateMinor: number;
  amountMinor: number;
  /** The line's VAT as checked; the bill's lines and VAT add up to `totalMinor`. */
  vatMinor: number;
}

export interface SupplierBill {
  /** Unique per approval and invoice; stored by the accounting system as the bill's reference. */
  reference: string;
  vendor: { name: string; trn: string | null; email: string | null };
  billNumber: string;
  billDate: string;
  dueDate: string | null;
  currency: string;
  lines: BillLine[];
  totalMinor: number;
  /** A credit note is posted as a vendor credit, never as a bill (10-testing edge 39). */
  isCreditNote: boolean;
  note: string | null;
  attachment: { filename: string; contentType: string; bytes: () => Promise<Uint8Array> } | null;
}

export interface PostedBill {
  postingRef: string;
  /** The total the accounting system shows for the bill, when it says (checked against the approval). */
  postedTotalMinor?: number | null;
}

/** A customer invoice as the accounting system has it now (02 §3.11: the balance before a reminder). */
export interface ReceivableBalance {
  number: string;
  balanceMinor: number;
  status: 'open' | 'partially_paid' | 'paid' | 'overdue' | 'written_off';
}

export interface AccountingAdapter {
  readonly adapter: string;
  /** "Zoho Books", "Excel export": how the screens name it. */
  readonly label: string;
  /** The bill already posted under this reference, if any (a retry after a lost response). */
  findBill(reference: string): Promise<Result<PostedBill | null, IntegrationError>>;
  postSupplierBill(bill: SupplierBill): Promise<Result<PostedBill, IntegrationError>>;
  /**
   * Current balances of these customer invoices; null when this system does not hold receivables (an
   * export, the demo), so Marsa's own records stand.
   */
  invoiceBalances(numbers: string[]): Promise<Result<ReceivableBalance[] | null, IntegrationError>>;
}
