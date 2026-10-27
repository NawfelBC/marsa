import { describe, expect, it } from 'vitest';
import { checkTiles, correctedTotal, issueOf, lineRows, totalsOf, unbilledHint, type CheckRow } from './view';

// INV-20931 as the engine checks it (09 §1.5): AED 2,150 gap, waiting time not in quote Q-1101.
const lines = [
  {
    description: 'Haulage Jebel Ali → Al Quoz',
    qty: 2,
    unitPriceMinor: 120_000,
    amountMinor: 240_000,
    chargeCode: 'TRANSPORT_LOCAL',
  },
  {
    description: 'Waiting time at port',
    qty: 4,
    unit: 'h',
    unitPriceMinor: 15_000,
    amountMinor: 60_000,
    chargeCode: 'WAITING',
  },
  {
    description: 'Port gate pass',
    qty: 2,
    unitPriceMinor: 8_500,
    amountMinor: 17_000,
    chargeCode: 'PORT_FEES',
  },
];
const checks: CheckRow[] = [
  {
    kind: 'invoice_arithmetic',
    result: 'fail',
    message: 'Printed total AED 5,478.50; lines and VAT add up to AED 3,328.50',
    details: {
      linesMinor: 317_000,
      vatMinor: 15_850,
      correctTotalMinor: 332_850,
      printedTotalMinor: 547_850,
      differenceMinor: 215_000,
      amountAtStakeMinor: 215_000,
    },
  },
  { kind: 'invoice_vat', result: 'pass', message: 'VAT 5% correct', details: {} },
  {
    kind: 'invoice_trn',
    result: 'pass',
    message: 'Present, valid format',
    details: { trn: '100234567800003' },
  },
  { kind: 'invoice_duplicate', result: 'pass', message: 'None found', details: {} },
  {
    kind: 'invoice_vs_expected_cost',
    result: 'warn',
    message: 'Waiting time at port is not in the quote',
    details: {
      lines: [
        { index: 0, verdict: 'as_quoted', expectedMinor: 240_000, differenceMinor: 0 },
        { index: 1, verdict: 'not_in_quote', expectedMinor: null, differenceMinor: null },
        { index: 2, verdict: 'as_quoted', expectedMinor: 17_000, differenceMinor: 0 },
      ],
      unbilled: [{ index: 1, amountMinor: 60_000, chargeCode: 'WAITING' }],
    },
  },
];

describe('invoice view (02 §2.8)', () => {
  it('names the problem of each flagged invoice as the mockup does', () => {
    expect(issueOf(checks, 'AED')).toMatchObject({ text: "Total doesn't match lines", category: 'totals' });
    expect(
      issueOf([{ kind: 'invoice_trn', result: 'fail', message: 'x', details: {} }], 'AED'),
    ).toMatchObject({
      text: 'Tax number missing',
      tone: 'crit',
    });
    expect(
      issueOf(
        [{ kind: 'invoice_duplicate', result: 'fail', message: 'x', details: { duplicateOf: 'INV-77310' } }],
        'AED',
      ).text,
    ).toBe('Possible duplicate of INV-77310');
    expect(
      issueOf(
        [
          {
            kind: 'invoice_vs_expected_cost',
            result: 'fail',
            message: 'x',
            details: { amountAtStakeMinor: 64_000 },
          },
        ],
        'AED',
      ).text,
    ).toBe('AED 640 above the quoted cost');
    expect(
      issueOf(
        [
          {
            kind: 'invoice_arithmetic',
            result: 'fail',
            message: 'x',
            details: { duplicateLine: 'Delivery order extension' },
          },
        ],
        'AED',
      ).text,
    ).toBe('Delivery order extension charged twice');
    expect(issueOf([], 'AED').category).toBeNull();
  });

  it('builds the four check tiles', () => {
    expect(checkTiles(checks, 'AED', 5)).toEqual([
      { label: 'Total vs lines', value: 'AED 2,150 gap', tone: 'warn' },
      { label: 'VAT 5%', value: 'Correct', tone: 'ok' },
      { label: 'Supplier tax number', value: 'Present, valid format', tone: 'ok' },
      { label: 'Duplicate', value: 'None found', tone: 'ok' },
    ]);
    expect(checkTiles([], 'AED', 5).every((t) => t.value === 'Not checked')).toBe(true);
    expect(
      checkTiles([{ kind: 'invoice_trn', result: 'fail', message: 'x', details: {} }], 'AED', 5)[2],
    ).toMatchObject({ value: 'Missing', tone: 'warn' });
  });

  it('compares the lines with the quote and adds up the totals', () => {
    expect(
      lineRows(lines, checks, 'AED', 'AED').map((r) => [r.qty, r.rate, r.amount, r.verdict?.text]),
    ).toEqual([
      ['2', '1,200.00', '2,400.00', 'As quoted'],
      // The printed unit stays with the quantity (the mockup's "4 h").
      ['4 h', '150.00', '600.00', 'Not in quote · bill to customer?'],
      ['2', '85.00', '170.00', 'As quoted'],
    ]);
    expect(totalsOf(lines, checks, 'AED', 15_850, 547_850)).toEqual({
      subtotal: '3,170.00',
      vat: '158.50',
      correct: '3,328.50',
      printed: '5,478.50',
      gap: 'AED 2,150 too high',
    });
    expect(correctedTotal(checks, 547_850)).toBe(332_850);
    expect(correctedTotal(checks.slice(1), 547_850)).toBeNull();
  });

  it('suggests billing the waiting time to the customer', () => {
    expect(unbilledHint(lines, checks, 'AED', 'Al Noor Trading')).toEqual({
      title: "Waiting time at port wasn't billed to the customer",
      fact: 'AED 600 of waiting time at port is a real cost on this shipment.',
      customerName: 'Al Noor Trading',
    });
    expect(unbilledHint(lines, checks.slice(0, 4), 'AED', null)).toBeNull();
  });

  it('a repeated per-container line is a muted "Line repeated" tile (B155)', () => {
    const repeated: CheckRow = {
      kind: 'invoice_arithmetic',
      result: 'warn',
      message: 'THC 40ft appears twice (AED 950.00): one per container or truck?',
      details: { repeatedLine: 'THC 40ft' },
    };
    expect(checkTiles([repeated], 'AED', 5)[0]).toEqual({
      label: 'Total vs lines',
      value: 'Line repeated',
      tone: 'muted',
    });
  });

  it('a cost already billed on the shipment says so, not "above the quoted cost" (B152)', () => {
    const again: CheckRow = {
      kind: 'invoice_vs_expected_cost',
      result: 'fail',
      message: 'Haulage Jebel Ali → Al Quoz was already billed on INV-20930',
      details: {
        alreadyBilled: true,
        amountAtStakeMinor: 240_000,
        lines: [{ index: 0, verdict: 'already_billed', expectedMinor: null, differenceMinor: 240_000 }],
      },
    };
    expect(issueOf([again], 'AED').text).toBe('Haulage Jebel Ali → Al Quoz was already billed on INV-20930');
    expect(lineRows(lines.slice(0, 1), [again], 'AED', 'AED')[0]!.verdict).toEqual({
      text: 'Already billed',
      tone: 'warn',
    });
  });
});
