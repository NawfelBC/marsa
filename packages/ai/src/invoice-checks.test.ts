import { describe, expect, it } from 'vitest';
import {
  checkChargeCodes,
  checkInvoiceExtraction,
  checkSupplierQuery,
  invoiceConfidence,
} from './invoice-checks';

// 06 §8.2 validators and §10 post-checks for the invoice prompts.

const f = (value: unknown, confidence = 0.95) => ({ value, confidence, source: { quote: null, page: 1 } });
const now = new Date('2026-10-27T05:46:00Z');
const extraction = (over: Record<string, unknown> = {}) =>
  ({
    supplierName: f('Gulf Line Haulage'),
    supplierTrn: f('100234567800003'),
    supplierAddress: f(null),
    matchedSupplierId: null,
    isTaxInvoice: f(true),
    documentKind: f('invoice'),
    invoiceNumber: f('INV-20931'),
    invoiceDate: f('2026-10-26'),
    dueDate: f('2026-11-26'),
    currency: f('AED'),
    lines: [
      {
        description: f('Haulage'),
        quantity: f(2),
        unitPrice: f(1200),
        amount: f(2400, 0.9),
        vatRate: f(5),
        vatAmount: f(120),
        shipmentRefs: [],
      },
    ],
    subtotal: f(3170),
    vatTotal: f(158.5),
    total: f(5478.5),
    shipmentReferences: [],
    bankDetailsPresent: f(true),
    notes: null,
    ...over,
  }) as Parameters<typeof checkInvoiceExtraction>[0];

describe('checkInvoiceExtraction', () => {
  it('keeps a supplier id only when it was a candidate', () => {
    const known = { knownSuppliers: [{ id: 's1', name: 'Gulf Line Haulage', trn: null }] };
    expect(
      checkInvoiceExtraction(extraction({ matchedSupplierId: 's1' }), known, now).data.matchedSupplierId,
    ).toBe('s1');
    expect(
      checkInvoiceExtraction(extraction({ matchedSupplierId: 'made-up' }), known, now).data.matchedSupplierId,
    ).toBeNull();
  });

  it('a malformed TRN and an implausible date are lowered; the confidence is the lowest critical field', () => {
    const r = checkInvoiceExtraction(
      extraction({ supplierTrn: f('10023456'), invoiceDate: f('2019-01-01') }),
      {},
      now,
    );
    expect(r.data.supplierTrn.confidence).toBe(0.57);
    expect(r.data.invoiceDate.confidence).toBe(0.57);
    expect(r.confidence).toBe(0.57);
    expect(checkInvoiceExtraction(extraction(), {}, now).confidence).toBe(0.9);
    expect(invoiceConfidence({})).toBe(0.5);
  });
});

describe('checkChargeCodes', () => {
  const input = {
    source: 'supplier_invoice' as const,
    organizationId: null,
    lines: [
      { index: 0, description: 'Haulage' },
      { index: 1, description: 'Gate pass' },
    ],
    chargeCodes: [{ code: 'TRANSPORT_LOCAL', name: 'Local delivery', vatCategory: 'standard', aliases: [] }],
  };
  it('codes outside the list become null; unknown lines are dropped', () => {
    const r = checkChargeCodes(
      {
        lines: [
          { index: 0, chargeCode: 'TRANSPORT_LOCAL', confidence: 0.9, reason: 'haulage' },
          { index: 1, chargeCode: 'INVENTED', confidence: 0.8, reason: '?' },
          { index: 7, chargeCode: 'TRANSPORT_LOCAL', confidence: 0.9, reason: '?' },
        ],
        notes: null,
      },
      input,
    );
    expect(r.data.lines.map((l) => l.chargeCode)).toEqual(['TRANSPORT_LOCAL', null]);
    expect(r.confidence).toBe(0.9);
    expect(checkChargeCodes({ lines: [], notes: null }, input).confidence).toBe(0);
  });
});

describe('checkSupplierQuery (number guard)', () => {
  const input = {
    supplier: { name: 'Gulf Line Haulage', contactName: null, language: 'en' as const },
    invoice: { number: 'INV-20931', date: '26 Oct 2026', total: 'AED 5,478.50', currency: 'AED' },
    issues: [
      {
        kind: 'invoice_arithmetic',
        message: 'Total does not match the lines',
        expected: 'AED 3,328.50',
        actual: 'AED 5,478.50',
      },
    ],
    signature: 'Khaleej Cargo Services',
  };
  it('accepts numbers from the input and refuses invented ones', () => {
    expect(
      checkSupplierQuery(
        {
          subject: 'INV-20931: total',
          body: 'The lines add up to AED 3,328.50, not AED 5,478.50.',
          notes: null,
        },
        input,
      ),
    ).toEqual({ ok: true });
    expect(
      checkSupplierQuery({ subject: 'INV-20931', body: 'Please refund AED 2,150.00.', notes: null }, input),
    ).toMatchObject({ ok: false });
  });
});
