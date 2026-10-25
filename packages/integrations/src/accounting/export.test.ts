import { describe, expect, it } from 'vitest';
import { FakeStorage } from '../storage/fake';
import { cell, ExportAccountingAdapter } from './export';
import type { SupplierBill } from './types';

// The monthly accounting export: one CSV per month, idempotent per reference.

const bill = (reference: string, over: Partial<SupplierBill> = {}): SupplierBill => ({
  reference,
  vendor: { name: 'Gulf Line Haulage, LLC', trn: '100234567800003', email: null },
  billNumber: 'INV-20931',
  billDate: '2026-10-26',
  dueDate: null,
  currency: 'AED',
  lines: [
    {
      description: 'Haulage "Jebel Ali"',
      accountCode: '5100',
      taxCode: 'SR',
      quantity: 2,
      rateMinor: 120_000,
      vatMinor: 12_000,
      amountMinor: 240_000,
    },
  ],
  totalMinor: 252_000,
  isCreditNote: false,
  note: null,
  attachment: null,
  ...over,
});

describe('ExportAccountingAdapter', () => {
  it('appends each bill once to the month’s CSV, quoting cells as needed', async () => {
    const storage = new FakeStorage();
    const adapter = new ExportAccountingAdapter(storage, 't1', () => new Date('2026-10-27T10:00:00Z'));
    expect(await adapter.findBill('r1')).toEqual({ ok: true, value: null });
    const posted = await adapter.postSupplierBill(bill('r1'));
    expect(posted).toMatchObject({
      ok: true,
      value: { postingRef: 'exports/t1/supplier-bills-2026-10.csv#r1' },
    });
    await adapter.postSupplierBill(bill('r1'));
    await adapter.postSupplierBill(bill('r2', { isCreditNote: true }));
    const text = new TextDecoder().decode(
      (await storage.get('exports/t1/supplier-bills-2026-10.csv'))!.bytes,
    );
    const rows = text.trim().split('\n');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toBe(
      'r1,INV-20931,"Gulf Line Haulage, LLC",100234567800003,2026-10-26,,AED,1,"Haulage ""Jebel Ali""",5100,SR,2,1200.00,2400.00,120.00,2520.00,bill,',
    );
    expect(rows[2]).toContain(',credit_note,');
    expect((await adapter.findBill('r1')).ok && (await adapter.findBill('r1'))).toMatchObject({
      value: { postingRef: expect.stringContaining('#r1') },
    });
  });

  it('refuses a bill without lines', async () => {
    const adapter = new ExportAccountingAdapter(new FakeStorage(), 't1', () => new Date());
    expect(await adapter.postSupplierBill(bill('r', { lines: [] }))).toMatchObject({
      ok: false,
      error: { kind: 'rejected' },
    });
  });
});

describe('cell', () => {
  it('never lets supplier text start a spreadsheet formula', () => {
    expect(cell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(cell('+1')).toBe("'+1");
    expect(cell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(cell(-5)).toBe('-5');
    expect(cell('a\rb')).toBe('"a\rb"');
  });
});
