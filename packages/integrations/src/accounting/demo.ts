import { createHash } from 'node:crypto';
import { ok, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { AccountingAdapter, PostedBill, ReceivableBalance, SupplierBill } from './types';

// The demo tenant's accounting system: a simulated Zoho Books that answers like the real one, so the
// demo shows "Posted to Zoho Books" without any account (09-demo). Deterministic references.

export class DemoAccountingAdapter implements AccountingAdapter {
  readonly adapter = 'accounting/demo';
  readonly label = 'Zoho Books';
  private readonly posted = new Map<string, PostedBill>();

  private refFor(reference: string, credit: boolean) {
    return `${credit ? 'VC' : 'BL'}-DEMO-${createHash('sha256').update(reference).digest('hex').slice(0, 8).toUpperCase()}`;
  }

  async findBill(reference: string): Promise<Result<PostedBill | null, IntegrationError>> {
    return ok(this.posted.get(reference) ?? null);
  }

  async postSupplierBill(bill: SupplierBill): Promise<Result<PostedBill, IntegrationError>> {
    const existing = this.posted.get(bill.reference);
    if (existing) return ok(existing);
    const posted = { postingRef: this.refFor(bill.reference, bill.isCreditNote) };
    this.posted.set(bill.reference, posted);
    return ok(posted);
  }

  /** The demo's receivables are Marsa's own seeded invoices (paid in the simulator, not here). */
  async invoiceBalances(): Promise<Result<ReceivableBalance[] | null, IntegrationError>> {
    return ok(null);
  }
}
