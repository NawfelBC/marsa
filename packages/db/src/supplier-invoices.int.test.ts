import { checkInvoice } from '@marsa/core/invoices';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { organizationsRepo, shipmentsRepo, supplierInvoicesRepo } from './repos';
import { unwrap } from './scope';
import { approvals, checks, quotes, type SupplierInvoiceLine } from './schema';

// A quoted cost is paid once (B152): the lines of a shipment's passed or posted supplier invoices come off
// the quote before the next invoice is compared, the same total for the same shipment from the same
// supplier is a warning whatever the number, and without a chosen option the recommended one is expected.

const db = testDb();
afterAll(() => db.close());
let t: TestTenant;
let supplierId: string;
let shipmentId: string;

const costOptions = {
  chargeCodes: DEFAULT_RULES.invoices.chargeCodes.map((c) => c.code),
  baseCurrency: 'AED',
};

const freight = (aed: number): SupplierInvoiceLine => ({
  description: 'Ocean freight',
  qty: 1,
  unitPriceMinor: aed * 100,
  amountMinor: aed * 100,
  vatRate: 0,
  vatMinor: 0,
  chargeCode: 'FREIGHT',
});

async function invoice(over: {
  number: string;
  status: 'ready_to_post' | 'posted' | 'flagged' | 'rejected' | 'pending_approval';
  lines?: SupplierInvoiceLine[];
  documentKind?: 'invoice' | 'credit_note';
  invoiceDate?: string | null;
  shipmentId?: string | null;
  supplierId?: string;
  receivedAt?: Date;
  tenant?: TestTenant;
}) {
  const tenant = over.tenant ?? t;
  const lines = over.lines ?? [freight(10_000)];
  const total = lines.reduce((s, l) => s + l.amountMinor, 0);
  const { id } = await supplierInvoicesRepo.createFromFile(tenant.scope, {
    fileId: null,
    documentId: null,
    supplierId: over.supplierId ?? supplierId,
    shipmentId: over.shipmentId === undefined ? shipmentId : over.shipmentId,
    quoteId: null,
    invoiceNumber: over.number,
    invoiceNumberNormalized: over.number.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
    invoiceDate: over.invoiceDate === undefined ? '2026-10-20' : over.invoiceDate,
    dueDate: null,
    currency: 'AED',
    subtotalMinor: total,
    vatMinor: 0,
    totalMinor: total,
    lines,
    supplierTrn: null,
    documentKind: over.documentKind ?? 'invoice',
    extracted: null,
    aiCallId: null,
    receivedAt: over.receivedAt ?? new Date('2026-10-20T08:00:00Z'),
  });
  await supplierInvoicesRepo.setStatus(tenant.scope, [id], over.status, new Date('2026-10-20T09:00:00Z'));
  return id;
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'AP netting' });
  supplierId = (await organizationsRepo.createOrganization(t.scope, { name: 'Gulf Line', kind: 'carrier' }))
    .id;
  const customerId = (
    await organizationsRepo.createOrganization(t.scope, { name: 'Oasis', kind: 'customer' })
  ).id;
  shipmentId = (
    await shipmentsRepo.createShipment(t.scope, { mode: 'sea_fcl', direction: 'import', customerId })
  ).id;
  // Two options, none chosen; B is the recommended one and costs AED 10,000 of freight.
  await unwrap(db)
    .insert(quotes)
    .values({
      tenantId: t.id,
      number: `Q-${newTraceId().slice(-6)}`,
      status: 'won',
      shipmentId,
      options: [
        {
          label: 'Option A',
          recommended: false,
          costLines: [
            { chargeCode: 'FREIGHT', description: 'Freight', amountMinor: 1_200_000, currency: 'AED' },
          ],
        },
        {
          label: 'Option B',
          recommended: true,
          costLines: [
            { chargeCode: 'FREIGHT', description: 'Freight', amountMinor: 1_000_000, currency: 'AED' },
          ],
        },
      ],
    });
});

describe('supplier invoices against what the shipment already billed (B152)', () => {
  it('without a chosen option the recommended one is the expected cost', async () => {
    const expected = await supplierInvoicesRepo.expectedCost(t.scope, shipmentId, costOptions);
    expect(expected?.lines.map((l) => l.amountMinor)).toEqual([1_000_000]);
  });

  it('the same freight billed again under another number fails; flagged, rejected and credit notes bill nothing', async () => {
    const first = await invoice({ number: 'INV-5521', status: 'posted', invoiceDate: '2026-06-01' });
    await invoice({ number: 'INV-5530', status: 'flagged' });
    await invoice({ number: 'INV-5531', status: 'rejected' });
    await invoice({ number: 'CN-12', status: 'posted', documentKind: 'credit_note' });
    const second = await invoice({ number: 'SI/26/0098', status: 'ready_to_post' });

    const billed = await supplierInvoicesRepo.billedOnShipment(t.scope, { shipmentId, excludeId: second });
    expect(billed.map((b) => b.invoiceNumber)).toEqual(['INV-5521']);
    // The first invoice does not net against itself.
    expect(await supplierInvoicesRepo.billedOnShipment(t.scope, { shipmentId, excludeId: first })).toEqual([
      expect.objectContaining({ invoiceNumber: 'SI/26/0098', amountMinor: 1_000_000 }),
    ]);

    // Same supplier and shipment, months apart: still in the list the duplicate check reads.
    const earlier = await supplierInvoicesRepo.earlierInvoices(t.scope, {
      supplierId,
      excludeId: second,
      since: '2026-09-01',
      fileSha256: null,
      shipmentId,
    });
    expect(earlier.map((e) => e.invoiceNumber)).toContain('INV-5521');

    const expected = await supplierInvoicesRepo.expectedCost(t.scope, shipmentId, costOptions);
    const checks = checkInvoice({
      invoice: {
        supplier: { id: supplierId, country: 'AE', trn: null, usualCurrency: null },
        trn: null,
        invoiceNumber: 'SI/26/0098',
        invoiceDate: '2026-10-20',
        currency: 'AED',
        documentKind: 'invoice',
        lines: [{ ...freight(10_000), quantity: 1, chargeCode: 'FREIGHT' }],
        subtotalMinor: 1_000_000,
        vatMinor: 0,
        totalMinor: 1_000_000,
        fileSha256: null,
        shipmentId,
      },
      earlier,
      expected: expected!.lines,
      billed,
      rules: DEFAULT_RULES,
    });
    expect(checks.find((c) => c.kind === 'invoice_vs_expected_cost')).toMatchObject({
      result: 'fail',
      message: 'Ocean freight was already billed on INV-5521',
    });
    expect(checks.find((c) => c.kind === 'invoice_duplicate')).toMatchObject({
      result: 'warn',
      details: { sameShipment: true },
    });
  });
});

describe('a quote the engine priced (B158)', () => {
  it('its option lines are the expected cost, and a second bill of the freight is netted', async () => {
    const customerId = (
      await organizationsRepo.createOrganization(t.scope, { name: 'Engine customer', kind: 'customer' })
    ).id;
    const engineShipment = (
      await shipmentsRepo.createShipment(t.scope, { mode: 'sea_fcl', direction: 'import', customerId })
    ).id;
    // As `price-quote` stores it: engine lines with cost and sell, no costLines; option A chosen.
    await unwrap(db)
      .insert(quotes)
      .values({
        tenantId: t.id,
        number: `Q-${newTraceId().slice(-6)}`,
        status: 'won',
        shipmentId: engineShipment,
        selectedOptionIndex: 0,
        options: [
          {
            id: 'A',
            label: 'Option A · direct',
            currency: 'AED',
            recommended: true,
            lines: [
              {
                code: 'FRT',
                label: 'Sea freight',
                basis: '1 × 40′',
                costMinor: 900_000,
                sellMinor: 1_000_000,
                vatCategory: 'zero',
              },
              {
                code: 'BAF',
                label: 'BAF',
                basis: '1 × USD 27',
                costMinor: 100_000,
                sellMinor: 110_000,
                vatCategory: 'zero',
              },
              {
                code: 'THC',
                label: 'Terminal handling',
                basis: '1 × 40′',
                costMinor: 95_000,
                sellMinor: 105_000,
                vatCategory: 'zero',
              },
            ],
          },
        ],
      });
    const expected = await supplierInvoicesRepo.expectedCost(t.scope, engineShipment, costOptions);
    expect(expected?.lines).toEqual([
      { chargeCode: 'FREIGHT', description: 'Sea freight', amountMinor: 1_000_000, currency: 'AED' },
      { chargeCode: 'THC', description: 'Terminal handling', amountMinor: 95_000, currency: 'AED' },
    ]);

    const thc: SupplierInvoiceLine = {
      description: 'THC 40ft',
      qty: 1,
      unitPriceMinor: 95_000,
      amountMinor: 95_000,
      vatRate: 0,
      vatMinor: 0,
      chargeCode: 'THC',
    };
    await invoice({
      number: 'MSC-1',
      status: 'posted',
      shipmentId: engineShipment,
      lines: [freight(10_000), thc],
    });
    const second = await invoice({ number: 'MSC-77', status: 'ready_to_post', shipmentId: engineShipment });
    const billed = await supplierInvoicesRepo.billedOnShipment(t.scope, {
      shipmentId: engineShipment,
      excludeId: second,
    });
    const checks = checkInvoice({
      invoice: {
        supplier: { id: supplierId, country: 'AE', trn: null, usualCurrency: null },
        trn: null,
        invoiceNumber: 'MSC-77',
        invoiceDate: '2026-10-20',
        currency: 'AED',
        documentKind: 'invoice',
        lines: [{ ...freight(10_000), quantity: 1, chargeCode: 'FREIGHT' }],
        subtotalMinor: 1_000_000,
        vatMinor: 0,
        totalMinor: 1_000_000,
        fileSha256: null,
        shipmentId: engineShipment,
      },
      earlier: [],
      expected: expected!.lines,
      billed,
      rules: DEFAULT_RULES,
    });
    expect(checks.find((c) => c.kind === 'invoice_vs_expected_cost')).toMatchObject({
      result: 'fail',
      message: 'Ocean freight was already billed on MSC-1',
    });
    // Without the earlier bill the same invoice is as quoted.
    const alone = checkInvoice({
      invoice: {
        supplier: { id: supplierId, country: 'AE', trn: null, usualCurrency: null },
        trn: null,
        invoiceNumber: 'MSC-77',
        invoiceDate: '2026-10-20',
        currency: 'AED',
        documentKind: 'invoice',
        lines: [{ ...freight(10_000), quantity: 1, chargeCode: 'FREIGHT' }],
        subtotalMinor: 1_000_000,
        vatMinor: 0,
        totalMinor: 1_000_000,
        fileSha256: null,
      },
      earlier: [],
      expected: expected!.lines,
      rules: DEFAULT_RULES,
    });
    expect(alone.find((c) => c.kind === 'invoice_vs_expected_cost')).toMatchObject({ result: 'pass' });
  });
});

describe('the invoice list (02 §2.8)', () => {
  let list: TestTenant;
  const at = (day: number) => new Date(`2026-10-${String(day).padStart(2, '0')}T08:00:00Z`);

  beforeAll(async () => {
    // Its own company, so the netting cases above are not counted.
    list = await createTestTenant(db, { name: 'AP list' });
    const dune = (
      await organizationsRepo.createOrganization(list.scope, { name: 'Dune Haulage', kind: 'supplier' })
    ).id;
    const otherSupplier = (
      await organizationsRepo.createOrganization(list.scope, { name: 'Sino Bridge', kind: 'partner_agent' })
    ).id;
    const customerId = (
      await organizationsRepo.createOrganization(list.scope, { name: 'Oasis', kind: 'customer' })
    ).id;
    const road = (
      await shipmentsRepo.createShipment(list.scope, { mode: 'road', direction: 'import', customerId })
    ).id;
    const mine = (o: Parameters<typeof invoice>[0]) =>
      invoice({ tenant: list, supplierId: dune, shipmentId: road, ...o });
    const fail = async (id: string, kind: 'invoice_arithmetic' | 'invoice_duplicate' | 'invoice_trn') =>
      unwrap(db).insert(checks).values({
        tenantId: list.id,
        subjectType: 'supplier_invoice',
        subjectId: id,
        kind,
        result: 'fail',
        severity: 'warn',
        message: kind,
        details: {},
      });
    const approval = async (id: string, status: 'pending' | 'rejected', decidedAt?: Date) =>
      unwrap(db)
        .insert(approvals)
        .values({
          tenantId: list.id,
          crewRoleKey: 'accounts_payable_officer',
          kind: 'post_supplier_invoice',
          title: 'Post',
          status,
          payload: { invoiceIds: [id] },
          originalPayload: { invoiceIds: [id] },
          subjectType: 'supplier_invoice',
          subjectId: id,
          idempotencyKey: newTraceId(),
          traceId: newTraceId(),
          ...(decidedAt ? { decidedAt, decisionNote: 'Asked supplier to confirm' } : {}),
        });
    // Two waiting for a decision (days 25 and 27), two sent back (days 20 and 22).
    const w25 = await mine({ number: 'W-25', status: 'flagged', receivedAt: at(25) });
    const w27 = await mine({ number: 'W-27', status: 'flagged', receivedAt: at(27) });
    const s20 = await mine({
      number: 'S-20',
      status: 'flagged',
      receivedAt: at(20),
      supplierId: otherSupplier,
    });
    const s22 = await mine({ number: 'S-22', status: 'flagged', receivedAt: at(22) });
    await fail(w25, 'invoice_arithmetic');
    await fail(w25, 'invoice_duplicate');
    await fail(w27, 'invoice_trn');
    await fail(s20, 'invoice_duplicate');
    await fail(s22, 'invoice_arithmetic');
    await approval(w25, 'pending');
    await approval(w27, 'pending');
    await approval(s20, 'rejected', at(21));
    await approval(s22, 'rejected', at(23));
    await mine({ number: 'R-1', status: 'ready_to_post', receivedAt: at(26) });
    await mine({ number: 'R-2', status: 'pending_approval', receivedAt: at(24) });
    await mine({ number: 'P-1', status: 'posted', receivedAt: at(10) });
    await mine({ number: 'X-1', status: 'rejected', receivedAt: at(9) });
  });

  const numbers = async (
    view: supplierInvoicesRepo.InvoiceView,
    filter: supplierInvoicesRepo.InvoiceFilter = {},
  ) =>
    (await supplierInvoicesRepo.listInvoices(list.scope, { view, filter, page: 1, pageSize: 50 })).rows.map(
      (r) => r.invoiceNumber,
    );

  it('needs review: waiting for a decision newest first, then sent back longest waiting first', async () => {
    expect(await numbers('review')).toEqual(['W-27', 'W-25', 'S-20', 'S-22']);
    const page = await supplierInvoicesRepo.listInvoices(list.scope, {
      view: 'review',
      filter: {},
      page: 1,
      pageSize: 50,
    });
    const w25 = page.rows.find((r) => r.invoiceNumber === 'W-25')!;
    expect(w25.approvalId).not.toBeNull();
    expect(w25.declined).toBeNull();
    expect(w25.failed.map((f) => f.kind)).toEqual(['invoice_arithmetic', 'invoice_duplicate']);
    const s20 = page.rows.find((r) => r.invoiceNumber === 'S-20')!;
    expect(s20).toMatchObject({
      approvalId: null,
      supplierKind: 'partner_agent',
      supplierName: 'Sino Bridge',
    });
    expect(s20.declined).toEqual({ note: 'Asked supplier to confirm', at: at(21) });
  });

  it('ready holds the clean invoices and the ones in a batch; posted and all', async () => {
    expect(await numbers('ready')).toEqual(['R-1', 'R-2']);
    expect(await numbers('posted')).toEqual(['P-1']);
    expect(await numbers('all')).toHaveLength(8);
  });

  it('the issue filter lists an invoice under its headline only', async () => {
    // W-25 failed the total and the duplicate check: it counts as a total, never as a duplicate.
    expect(await numbers('review', { issue: 'totals' })).toEqual(['W-25', 'S-22']);
    expect(await numbers('review', { issue: 'duplicate' })).toEqual(['S-20']);
    expect(await numbers('review', { issue: 'vat' })).toEqual(['W-27']);
    expect(await numbers('review', { issue: 'above_quote' })).toEqual([]);
  });

  it('supplier, received and search narrow every view; wildcards are literal', async () => {
    const suppliers = await supplierInvoicesRepo.supplierOptions(list.scope);
    expect(suppliers.map((s) => s.name)).toEqual(['Dune Haulage', 'Sino Bridge']);
    const sino = suppliers.find((s) => s.name === 'Sino Bridge')!.id;
    expect(await numbers('all', { supplierId: sino })).toEqual(['S-20']);
    expect(await numbers('all', { receivedFrom: at(25) })).toEqual(['W-27', 'R-1', 'W-25']);
    expect(await numbers('all', { search: 's-2' })).toEqual(['S-22', 'S-20']);
    expect(await numbers('all', { search: 'sino' })).toEqual(['S-20']);
    expect(await numbers('all', { search: '%' })).toEqual([]);
  });

  it('pages: a page past the end shows the last one', async () => {
    const last = await supplierInvoicesRepo.listInvoices(list.scope, {
      view: 'all',
      filter: {},
      page: 99,
      pageSize: 3,
    });
    expect(last).toMatchObject({ total: 8, page: 3, pageCount: 3 });
    expect(last.rows).toHaveLength(2);
  });

  it('each tab counts exactly the list it opens, under the same filter', async () => {
    for (const filter of [{}, { issue: 'totals' as const }, { search: 'dune' }, { receivedFrom: at(24) }]) {
      const counts = await supplierInvoicesRepo.viewCounts(list.scope, filter);
      for (const view of ['review', 'ready', 'posted', 'all'] as const) {
        const page = await supplierInvoicesRepo.listInvoices(list.scope, {
          view,
          filter,
          page: 1,
          pageSize: 1,
        });
        expect(counts[view], `${view} ${JSON.stringify(filter)}`).toBe(page.total);
      }
    }
  });

  it('the email to the supplier and the pending billing decision, for this company only', async () => {
    const { id } = (
      await supplierInvoicesRepo.listInvoices(list.scope, {
        view: 'review',
        filter: {},
        page: 1,
        pageSize: 1,
      })
    ).rows[0]!;
    const message = {
      channel: 'email',
      to: [{ email: 'accounts@dune.example', name: 'Dune Haulage accounts', contactId: null }],
      subject: 'INV W-27',
      body: 'Dear Dune Haulage team, …',
      attachments: [{ fileId: newTraceId(), filename: 'inv.pdf' }],
    };
    const draft = (status: 'pending' | 'cancelled', createdAt: Date) =>
      unwrap(db).insert(approvals).values({
        tenantId: list.id,
        crewRoleKey: 'accounts_payable_officer',
        kind: 'send_email',
        title: 'Ask Dune Haulage to correct W-27',
        status,
        payload: { message },
        originalPayload: { message },
        subjectType: 'supplier_invoice',
        subjectId: id,
        idempotencyKey: newTraceId(),
        traceId: newTraceId(),
        createdAt,
      });
    await draft('pending', at(26));
    // A later draft that was withdrawn does not hide the live one.
    await draft('cancelled', at(27));
    expect(await supplierInvoicesRepo.supplierQuery(list.scope, id)).toMatchObject({
      status: 'pending',
      to: ['Dune Haulage accounts'],
      subject: 'INV W-27',
      attached: true,
    });
    expect(await supplierInvoicesRepo.supplierQuery(t.scope, id)).toBeNull();

    await unwrap(db)
      .insert(approvals)
      .values({
        tenantId: list.id,
        crewRoleKey: 'cost_controller',
        kind: 'bill_unbilled_cost',
        title: 'Bill waiting time',
        payload: {},
        originalPayload: {},
        idempotencyKey: `bill_unbilled_cost:${shipmentId}:WAITING`,
        traceId: newTraceId(),
      });
    expect(
      await supplierInvoicesRepo.pendingBilling(list.scope, { shipmentId, chargeCode: 'WAITING' }),
    ).not.toBeNull();
    expect(
      await supplierInvoicesRepo.pendingBilling(list.scope, { shipmentId, chargeCode: 'PORT' }),
    ).toBeNull();
    expect(
      await supplierInvoicesRepo.pendingBilling(t.scope, { shipmentId, chargeCode: 'WAITING' }),
    ).toBeNull();
  });
});

describe('duplicate candidates (pilot readiness)', () => {
  it('an earlier invoice whose date could not be read is still compared', async () => {
    // A scan with no readable date: excluded by the date window, the same invoice sent again passed.
    await invoice({ number: 'GLH-7781', status: 'ready_to_post', invoiceDate: null, shipmentId: null });
    const earlier = await supplierInvoicesRepo.earlierInvoices(t.scope, {
      supplierId,
      excludeId: null,
      since: '2026-10-01',
      fileSha256: null,
      shipmentId: null,
    });
    expect(earlier.map((e) => e.invoiceNumber)).toContain('GLH-7781');
  });
});
