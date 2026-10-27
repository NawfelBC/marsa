import { checkInvoice } from '@marsa/core/invoices';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { organizationsRepo, shipmentsRepo, supplierInvoicesRepo } from './repos';
import { unwrap } from './scope';
import { quotes, type SupplierInvoiceLine } from './schema';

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
  invoiceDate?: string;
  shipmentId?: string;
}) {
  const lines = over.lines ?? [freight(10_000)];
  const total = lines.reduce((s, l) => s + l.amountMinor, 0);
  const { id } = await supplierInvoicesRepo.createFromFile(t.scope, {
    fileId: null,
    documentId: null,
    supplierId,
    shipmentId: over.shipmentId ?? shipmentId,
    quoteId: null,
    invoiceNumber: over.number,
    invoiceNumberNormalized: over.number.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
    invoiceDate: over.invoiceDate ?? '2026-10-20',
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
    receivedAt: new Date('2026-10-20T08:00:00Z'),
  });
  await supplierInvoicesRepo.setStatus(t.scope, [id], over.status, new Date('2026-10-20T09:00:00Z'));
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
