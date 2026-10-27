import { checkInvoice } from '@marsa/core/invoices';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { organizationsRepo, shipmentsRepo, supplierInvoicesRepo } from './repos';
import { unwrap } from './scope';
import { quotes, type SupplierInvoiceLine } from './schema';

// A quoted cost is paid once (B109): the lines of a shipment's passed or posted supplier invoices come off
// the quote before the next invoice is compared, the same total for the same shipment from the same
// supplier is a warning whatever the number, and without a chosen option the recommended one is expected.

const db = testDb();
afterAll(() => db.close());
let t: TestTenant;
let supplierId: string;
let shipmentId: string;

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
}) {
  const lines = over.lines ?? [freight(10_000)];
  const total = lines.reduce((s, l) => s + l.amountMinor, 0);
  const { id } = await supplierInvoicesRepo.createFromFile(t.scope, {
    fileId: null,
    documentId: null,
    supplierId,
    shipmentId,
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

describe('supplier invoices against what the shipment already billed (B109)', () => {
  it('without a chosen option the recommended one is the expected cost', async () => {
    const expected = await supplierInvoicesRepo.expectedCost(t.scope, shipmentId);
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

    const expected = await supplierInvoicesRepo.expectedCost(t.scope, shipmentId);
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
