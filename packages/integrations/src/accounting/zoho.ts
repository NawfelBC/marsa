import { currencyExponent } from '@marsa/core/format';
import { err, ok, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import type { AccountingAdapter, PostedBill, ReceivableBalance, SupplierBill } from './types';

// Zoho Books (02 §3.4 step 5): bills (and vendor credits for credit notes) created through the v3 API
// with the PDF attached. The bill's reference_number is the approval's key for the invoice: before
// posting, the adapter looks for a bill with that reference, so a retry after a lost response never
// creates a second bill. Credentials (a refresh token per organisation) live encrypted on the
// connection; tokens are refreshed when they expire.

export interface ZohoCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  organizationId: string;
  /** Data centre: "com", "eu", "in", "com.au", "sa". */
  dataCentre: string;
}

type Fetch = typeof fetch;

export class ZohoBooksAdapter implements AccountingAdapter {
  readonly adapter = 'accounting/zoho';
  readonly label = 'Zoho Books';
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly creds: ZohoCredentials,
    private readonly http: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private get api() {
    return `https://www.zohoapis.${this.creds.dataCentre}/books/v3`;
  }

  private async accessToken(): Promise<Result<string, IntegrationError>> {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return ok(this.token.value);
    const url = new URL(`https://accounts.zoho.${this.creds.dataCentre}/oauth/v2/token`);
    url.search = new URLSearchParams({
      refresh_token: this.creds.refreshToken,
      client_id: this.creds.clientId,
      client_secret: this.creds.clientSecret,
      grant_type: 'refresh_token',
    }).toString();
    let res: Response;
    try {
      res = await this.http(url, { method: 'POST' });
    } catch {
      return err({ kind: 'unavailable', message: 'Zoho Books could not be reached', retryable: true });
    }
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res.ok || !body.access_token) {
      return err({
        kind: 'not_configured',
        message: `Zoho Books refused the connection (${body.error ?? res.status}): reconnect it in Settings › Connections`,
        retryable: false,
      });
    }
    this.token = { value: body.access_token, expiresAt: this.now() + (body.expires_in ?? 3600) * 1000 };
    return ok(body.access_token);
  }

  private async call<T>(
    method: string,
    path: string,
    init: { query?: Record<string, string>; json?: unknown; form?: FormData } = {},
  ): Promise<Result<T, IntegrationError>> {
    const token = await this.accessToken();
    if (!token.ok) return token;
    const url = new URL(`${this.api}${path}`);
    url.search = new URLSearchParams({
      organization_id: this.creds.organizationId,
      ...(init.query ?? {}),
    }).toString();
    let res: Response;
    try {
      res = await this.http(url, {
        method,
        headers: {
          Authorization: `Zoho-oauthtoken ${token.value}`,
          ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      });
    } catch {
      return err({ kind: 'unavailable', message: 'Zoho Books could not be reached', retryable: true });
    }
    const body = (await res.json().catch(() => ({}))) as { code?: number; message?: string } & T;
    if (res.status === 429 || res.status >= 500) {
      return err({
        kind: 'unavailable',
        message: `Zoho Books is busy (${res.status}); it will be tried again`,
        retryable: true,
      });
    }
    if (!res.ok || (body.code !== undefined && body.code !== 0)) {
      // A validation error a person must fix (an unknown account, a closed period): readable, not retried.
      return err({
        kind: 'rejected',
        message: `Zoho Books: ${body.message ?? `error ${res.status}`}`,
        retryable: false,
      });
    }
    return ok(body);
  }

  async findBill(reference: string): Promise<Result<PostedBill | null, IntegrationError>> {
    for (const [path, key] of [
      ['/bills', 'bills'],
      ['/vendorcredits', 'vendor_credits'],
    ] as const) {
      const found = await this.call<Record<string, Array<{ bill_id?: string; vendor_credit_id?: string }>>>(
        'GET',
        path,
        {
          query: { reference_number: reference },
        },
      );
      if (!found.ok) return found;
      const hit = found.value[key]?.[0];
      if (hit) return ok({ postingRef: hit.bill_id ?? hit.vendor_credit_id ?? reference });
    }
    return ok(null);
  }

  private async vendorId(bill: SupplierBill): Promise<Result<string, IntegrationError>> {
    const found = await this.call<{ contacts?: Array<{ contact_id: string }> }>('GET', '/contacts', {
      query: { contact_type: 'vendor', contact_name: bill.vendor.name },
    });
    if (!found.ok) return found;
    const id = found.value.contacts?.[0]?.contact_id;
    return id
      ? ok(id)
      : err({
          kind: 'rejected',
          message: `Create the vendor “${bill.vendor.name}” in Zoho Books first`,
          retryable: false,
        });
  }

  async postSupplierBill(bill: SupplierBill): Promise<Result<PostedBill, IntegrationError>> {
    const already = await this.findBill(bill.reference);
    if (!already.ok) return already;
    if (already.value) return ok(already.value);
    const vendor = await this.vendorId(bill);
    if (!vendor.ok) return vendor;
    // Amounts in major units of the bill's currency (KWD has 3 decimals, AED 2).
    const unit = 10 ** currencyExponent(bill.currency);
    const lineItems = bill.lines.map((l) => ({
      account_id: l.accountCode,
      description: l.description,
      quantity: l.quantity,
      rate: Math.abs(l.rateMinor) / unit,
      ...(l.taxCode ? { tax_id: l.taxCode } : {}),
    }));
    const common = {
      vendor_id: vendor.value,
      reference_number: bill.reference,
      date: bill.billDate,
      currency_code: bill.currency,
      line_items: lineItems,
      ...(bill.note ? { notes: bill.note } : {}),
    };
    const created = bill.isCreditNote
      ? await this.call<{ vendor_credit?: { vendor_credit_id: string; total?: number } }>(
          'POST',
          '/vendorcredits',
          {
            json: { ...common, vendor_credit_number: bill.billNumber },
          },
        )
      : await this.call<{ bill?: { bill_id: string; total?: number } }>('POST', '/bills', {
          json: {
            ...common,
            bill_number: bill.billNumber,
            ...(bill.dueDate ? { due_date: bill.dueDate } : {}),
          },
        });
    if (!created.ok) return created;
    const value = created.value as {
      bill?: { bill_id: string; total?: number };
      vendor_credit?: { vendor_credit_id: string; total?: number };
    };
    const id = value.bill?.bill_id ?? value.vendor_credit?.vendor_credit_id;
    // Zoho computes the total from the lines and their tax codes: what it shows is reported back, so a
    // missing tax code that dropped the VAT is caught against the approved total.
    const shown = value.bill?.total ?? value.vendor_credit?.total;
    const postedTotalMinor =
      typeof shown === 'number' ? Math.round(shown * unit) * (bill.isCreditNote ? -1 : 1) : null;
    if (!id)
      return err({ kind: 'unavailable', message: 'Zoho Books did not return the bill', retryable: true });
    if (bill.attachment && !bill.isCreditNote) {
      const form = new FormData();
      form.append(
        'attachment',
        // A copy on its own ArrayBuffer: what Blob accepts under the DOM typings too.
        new Blob([new Uint8Array(await bill.attachment.bytes()).buffer as ArrayBuffer], {
          type: bill.attachment.contentType,
        }),
        bill.attachment.filename,
      );
      // The bill exists; a failed attachment is reported but never undoes it.
      await this.call('POST', `/bills/${id}/attachment`, { form });
    }
    return ok({ postingRef: id, postedTotalMinor });
  }

  /**
   * Balances of these invoices (02 §3.11 step 1 and the executor's re-check, D10): one lookup per number
   * for a few, else every unpaid invoice page by page. An invoice Zoho does not know is left out.
   */
  async invoiceBalances(numbers: string[]): Promise<Result<ReceivableBalance[] | null, IntegrationError>> {
    type ZohoInvoice = { invoice_number?: string; balance?: number; status?: string; currency_code?: string };
    const wanted = new Set(numbers);
    const found: ZohoInvoice[] = [];
    if (numbers.length <= 10) {
      for (const number of numbers) {
        const res = await this.call<{ invoices?: ZohoInvoice[] }>('GET', '/invoices', {
          query: { invoice_number: number },
        });
        if (!res.ok) return res;
        found.push(...(res.value.invoices ?? []).filter((i) => i.invoice_number === number));
      }
    } else {
      for (let page = 1; page <= 50; page++) {
        const res = await this.call<{ invoices?: ZohoInvoice[]; page_context?: { has_more_page?: boolean } }>(
          'GET',
          '/invoices',
          { query: { filter_by: 'Status.All', page: String(page), per_page: '200' } },
        );
        if (!res.ok) return res;
        found.push(...(res.value.invoices ?? []).filter((i) => wanted.has(i.invoice_number ?? '')));
        if (!res.value.page_context?.has_more_page) break;
      }
    }
    return ok(
      found.flatMap((i) => {
        if (!i.invoice_number || typeof i.balance !== 'number') return [];
        const unit = 10 ** currencyExponent(i.currency_code ?? 'AED');
        const balanceMinor = Math.round(i.balance * unit);
        const status: ReceivableBalance['status'] =
          i.status === 'void'
            ? 'written_off'
            : balanceMinor <= 0
              ? 'paid'
              : i.status === 'overdue'
                ? 'overdue'
                : i.status === 'partially_paid'
                  ? 'partially_paid'
                  : 'open';
        return [{ number: i.invoice_number, balanceMinor: Math.max(0, balanceMinor), status }];
      }),
    );
  }
}
