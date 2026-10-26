import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SupplierBill } from './types';
import { ZohoBooksAdapter } from './zoho';

// Contract test (10-testing §1, 02 §3.4 acceptance): the requests the Zoho Books adapter makes, posting
// the same approval twice creates one bill, and how Zoho's errors map.

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const API = 'https://www.zohoapis.com/books/v3';
const zoho = () =>
  new ZohoBooksAdapter({
    clientId: 'cid',
    clientSecret: 'secret',
    refreshToken: 'rt',
    organizationId: '6000',
    dataCentre: 'com',
  });
const bill = (over: Partial<SupplierBill> = {}): SupplierBill => ({
  reference: 'marsa:approval-1:inv-1',
  vendor: { name: 'Gulf Line Haulage', trn: '100234567800003', email: null },
  billNumber: 'INV-20931',
  billDate: '2026-10-26',
  dueDate: '2026-11-26',
  currency: 'AED',
  lines: [
    {
      description: 'Haulage',
      accountCode: '460000001',
      taxCode: 'tax5',
      quantity: 2,
      rateMinor: 120_000,
      amountMinor: 240_000,
      vatMinor: 12_000,
    },
  ],
  totalMinor: 252_000,
  isCreditNote: false,
  note: null,
  attachment: {
    filename: 'INV-20931.pdf',
    contentType: 'application/pdf',
    bytes: async () => new Uint8Array([37, 80, 68, 70]),
  },
  ...over,
});

function zohoServer() {
  const bills: Array<{ bill_id: string; reference_number: string; body: Record<string, unknown> }> = [];
  const seen = { tokens: 0, attachments: 0, auth: [] as string[] };
  server.use(
    http.post('https://accounts.zoho.com/oauth/v2/token', ({ request }) => {
      seen.tokens++;
      const url = new URL(request.url);
      expect(url.searchParams.get('grant_type')).toBe('refresh_token');
      return HttpResponse.json({ access_token: 'tok', expires_in: 3600 });
    }),
    http.get(`${API}/bills`, ({ request }) => {
      seen.auth.push(request.headers.get('authorization') ?? '');
      const ref = new URL(request.url).searchParams.get('reference_number');
      return HttpResponse.json({ code: 0, bills: bills.filter((b) => b.reference_number === ref) });
    }),
    http.get(`${API}/vendorcredits`, () => HttpResponse.json({ code: 0, vendor_credits: [] })),
    http.get(`${API}/contacts`, ({ request }) => {
      const name = new URL(request.url).searchParams.get('contact_name');
      return HttpResponse.json({
        code: 0,
        contacts: name === 'Gulf Line Haulage' ? [{ contact_id: 'v1' }] : [],
      });
    }),
    http.post(`${API}/bills`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      const id = `b${bills.length + 1}`;
      bills.push({ bill_id: id, reference_number: String(body.reference_number), body });
      return HttpResponse.json({ code: 0, bill: { bill_id: id, total: 2520 } });
    }),
    http.post(`${API}/bills/:id/attachment`, () => {
      seen.attachments++;
      return HttpResponse.json({ code: 0 });
    }),
  );
  return { bills, seen };
}

describe('Zoho Books adapter', () => {
  it('creates the bill with the vendor, lines, taxes and reference, and attaches the PDF', async () => {
    const { bills, seen } = zohoServer();
    const posted = await zoho().postSupplierBill(bill());
    expect(posted).toEqual({ ok: true, value: { postingRef: 'b1', postedTotalMinor: 252_000 } });
    expect(bills[0]!.body).toMatchObject({
      vendor_id: 'v1',
      bill_number: 'INV-20931',
      reference_number: 'marsa:approval-1:inv-1',
      due_date: '2026-11-26',
      line_items: [{ account_id: '460000001', tax_id: 'tax5', quantity: 2, rate: 1200 }],
    });
    expect(seen.attachments).toBe(1);
    expect(seen.auth[0]).toBe('Zoho-oauthtoken tok');
  });

  it('posting the same approval twice creates one bill (the retry finds it)', async () => {
    const { bills, seen } = zohoServer();
    const adapter = zoho();
    await adapter.postSupplierBill(bill());
    const again = await zoho().postSupplierBill(bill());
    expect(again).toEqual({ ok: true, value: { postingRef: 'b1' } });
    expect(bills).toHaveLength(1);
    expect(seen.tokens).toBe(2);
    // One adapter reuses its token.
    await adapter.findBill('x');
    expect(seen.tokens).toBe(2);
  });

  it('a vendor missing in Zoho blocks posting with a readable message', async () => {
    zohoServer();
    const r = await zoho().postSupplierBill(
      bill({ vendor: { name: 'New Trucker', trn: null, email: null } }),
    );
    expect(r).toEqual({
      ok: false,
      error: {
        kind: 'rejected',
        message: 'Create the vendor “New Trucker” in Zoho Books first',
        retryable: false,
      },
    });
  });

  it('a validation error is rejected (not retried); a 503 is retried; a revoked token says reconnect', async () => {
    zohoServer();
    server.use(
      http.post(`${API}/bills`, () =>
        HttpResponse.json({ code: 1001, message: 'Account is inactive' }, { status: 400 }),
      ),
    );
    expect(await zoho().postSupplierBill(bill())).toMatchObject({
      ok: false,
      error: { kind: 'rejected', message: 'Zoho Books: Account is inactive' },
    });
    server.use(http.post(`${API}/bills`, () => new HttpResponse(null, { status: 503 })));
    expect(await zoho().postSupplierBill(bill())).toMatchObject({
      ok: false,
      error: { kind: 'unavailable', retryable: true },
    });
    server.use(
      http.post('https://accounts.zoho.com/oauth/v2/token', () =>
        HttpResponse.json({ error: 'invalid_code' }, { status: 400 }),
      ),
    );
    expect(await zoho().findBill('x')).toMatchObject({ ok: false, error: { kind: 'not_configured' } });
  });

  it('a credit note is posted as a vendor credit, never as a bill', async () => {
    const { bills } = zohoServer();
    let credit: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API}/vendorcredits`, async ({ request }) => {
        credit = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ code: 0, vendor_credit: { vendor_credit_id: 'vc1', total: 2520 } });
      }),
    );
    const r = await zoho().postSupplierBill(bill({ isCreditNote: true, billNumber: 'CN-12' }));
    expect(r).toEqual({ ok: true, value: { postingRef: 'vc1', postedTotalMinor: -252_000 } });
    expect(credit).toMatchObject({
      vendor_credit_number: 'CN-12',
      reference_number: 'marsa:approval-1:inv-1',
    });
    expect(bills).toHaveLength(0);
  });
});

describe('Zoho Books receivables (02 §3.11)', () => {
  it('reads balances by invoice number, maps paid, partly paid and void, and skips unknown numbers', async () => {
    const book: Record<string, { balance: number; status: string; currency_code: string }> = {
      'KCS-INV-27101': { balance: 0, status: 'paid', currency_code: 'AED' },
      'KCS-INV-27102': { balance: 2400.5, status: 'partially_paid', currency_code: 'AED' },
      'KCS-INV-27103': { balance: 120.25, status: 'overdue', currency_code: 'USD' },
      'KCS-INV-27104': { balance: 50, status: 'void', currency_code: 'AED' },
    };
    server.use(
      http.post('https://accounts.zoho.com/oauth/v2/token', () =>
        HttpResponse.json({ access_token: 'at', expires_in: 3600 }),
      ),
      http.get(`${API}/invoices`, ({ request }) => {
        const number = new URL(request.url).searchParams.get('invoice_number') ?? '';
        const found = book[number];
        return HttpResponse.json({
          code: 0,
          invoices: found ? [{ invoice_number: number, ...found }] : [],
        });
      }),
    );
    const result = await zoho().invoiceBalances([...Object.keys(book), 'KCS-INV-99999']);
    expect(result).toEqual({
      ok: true,
      value: [
        { number: 'KCS-INV-27101', balanceMinor: 0, status: 'paid' },
        { number: 'KCS-INV-27102', balanceMinor: 240_050, status: 'partially_paid' },
        { number: 'KCS-INV-27103', balanceMinor: 12_025, status: 'overdue' },
        { number: 'KCS-INV-27104', balanceMinor: 5_000, status: 'written_off' },
      ],
    });
  });

  it('pages through every invoice when many are asked for', async () => {
    const numbers = Array.from({ length: 12 }, (_, i) => `KCS-INV-${28000 + i}`);
    const pages: string[] = [];
    server.use(
      http.post('https://accounts.zoho.com/oauth/v2/token', () =>
        HttpResponse.json({ access_token: 'at', expires_in: 3600 }),
      ),
      http.get(`${API}/invoices`, ({ request }) => {
        const page = new URL(request.url).searchParams.get('page') ?? '1';
        pages.push(page);
        const slice = page === '1' ? numbers.slice(0, 8) : numbers.slice(8);
        return HttpResponse.json({
          code: 0,
          invoices: slice.map((n) => ({
            invoice_number: n,
            balance: 10,
            status: 'sent',
            currency_code: 'AED',
          })),
          page_context: { has_more_page: page === '1' },
        });
      }),
    );
    const result = await zoho().invoiceBalances(numbers);
    expect(pages).toEqual(['1', '2']);
    expect(result.ok && result.value?.length).toBe(12);
  });
});
