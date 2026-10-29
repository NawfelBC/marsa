import { describe, expect, it } from 'vitest';
import {
  checkLines,
  correctedTotal,
  duplicateRef,
  headlineOf,
  issueNote,
  issueOf,
  lineRows,
  numberSource,
  receivedShort,
  receivedText,
  totalsOf,
  unbilledHint,
  waitingFor,
  type CheckRow,
} from './view';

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
      question: 'Bill the AED 600 waiting time at port?',
      fact: 'AED 600 of waiting time at port is a real cost on this shipment.',
      unbilled: 'AED 600 of waiting time at port was never billed',
      customerName: 'Al Noor Trading',
    });
    expect(unbilledHint(lines, checks.slice(0, 4), 'AED', null)).toBeNull();
  });

  it('a repeated per-container line is a warning, not a failure (B155)', () => {
    const repeated: CheckRow = {
      kind: 'invoice_arithmetic',
      result: 'warn',
      message: 'THC 40ft appears twice (AED 950.00): one per container or truck?',
      details: { repeatedLine: 'THC 40ft' },
    };
    expect(checkLines([repeated], 5)).toEqual([
      {
        status: 'warn',
        lead: null,
        text: 'THC 40ft appears twice (AED 950.00): one per container or truck?',
      },
    ]);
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
    expect(checkLines([again], 5)[0]).toMatchObject({ status: 'fail', lead: 'Billed before.' });
    expect(lineRows(lines.slice(0, 1), [again], 'AED', 'AED')[0]!.verdict).toEqual({
      text: 'Already billed',
      tone: 'warn',
    });
  });
});

describe('the list and page wording (design/screens/Invoices, InvoiceDetail)', () => {
  const failed = checks.filter((c) => c.result === 'fail');
  it('a total above its lines: the gap under the issue, the page heading says by how much', () => {
    expect(issueNote(failed, 'AED', 'AED', null)).toBe('AED 2,150 too high');
    expect(headlineOf(failed, 'AED', 'AED')).toBe('Total is AED 2,150 above its lines');
    const below = [{ ...failed[0]!, details: { ...failed[0]!.details, differenceMinor: -5_000 } }];
    expect(issueNote(below, 'AED', 'AED', null)).toBe('AED 50 too low');
    expect(headlineOf(below, 'AED', 'AED')).toBe('Total is AED 50 below its lines');
  });

  it('a missing tax number says what it costs; a line charged twice keeps its own heading', () => {
    const trn: CheckRow[] = [{ kind: 'invoice_trn', result: 'fail', message: 'x', details: {} }];
    expect(issueNote(trn, 'AED', 'AED', null)).toBe("VAT can't be reclaimed without it");
    expect(headlineOf(trn, 'AED', 'AED')).toBe('Tax number missing');
    const twice: CheckRow[] = [
      {
        kind: 'invoice_arithmetic',
        result: 'fail',
        message: 'x',
        details: { duplicateLine: 'DO extension', amountAtStakeMinor: 45_000 },
      },
    ];
    expect(headlineOf(twice, 'AED', 'AED')).toBe('DO extension charged twice');
    expect(issueNote(twice, 'AED', 'AED', null)).toBe('AED 450 at stake');
  });

  it('a possible duplicate links to the invoice it may repeat', () => {
    const ID = '0b6f3c1e-8d2a-4f5b-9c7e-1a2b3c4d5e6f';
    const dup = (result: string, details: Record<string, unknown>): CheckRow[] => [
      { kind: 'invoice_duplicate', result, message: 'x', details },
    ];
    expect(duplicateRef(dup('fail', { duplicateOf: 'INV-77310', duplicateOfId: ID }))).toEqual({
      label: 'INV-77310',
      href: `/app/invoices/${ID}`,
    });
    expect(duplicateRef(dup('warn', { duplicateOf: 'INV-77310', duplicateOfId: ID }))).not.toBeNull();
    // Nothing to open: passed, no number to point at, or an older check without the id.
    expect(duplicateRef(dup('pass', { duplicateOf: 'INV-77310', duplicateOfId: ID }))).toBeNull();
    expect(duplicateRef(dup('fail', { duplicateOf: null, duplicateOfId: ID }))).toBeNull();
    expect(duplicateRef(dup('fail', { duplicateOf: 'INV-77310' }))).toBeNull();
    expect(duplicateRef(dup('fail', { duplicateOf: 'INV-77310', duplicateOfId: 'INV-77310' }))).toBeNull();
    expect(duplicateRef(dup('fail', { missingNumber: true }))).toBeNull();
    expect(duplicateRef([])).toBeNull();
  });

  it('once sent back, the note says when, and the row who it waits for', () => {
    const dup: CheckRow[] = [
      { kind: 'invoice_duplicate', result: 'fail', message: 'x', details: { duplicateOf: 'INV-77310' } },
    ];
    expect(issueNote(dup, 'USD', 'AED', null)).toBeNull();
    expect(issueNote(dup, 'USD', 'AED', { note: 'Asked supplier to confirm', at: '22 Oct' })).toBe(
      'Asked supplier to confirm · 22 Oct',
    );
    expect(issueNote(dup, 'USD', 'AED', { note: null, at: '22 Oct' })).toBe('Sent back · 22 Oct');
    expect(waitingFor('carrier')).toBe('Waiting for carrier');
    expect(waitingFor('partner_agent')).toBe('Waiting for supplier');
    expect(waitingFor(null)).toBe('Waiting for supplier');
  });

  it('received: today and yesterday with the time, then the weekday and date', () => {
    const now = new Date('2026-10-27T08:00:00Z'); // Tuesday, 12:00 in Dubai
    const tz = 'Asia/Dubai';
    expect(receivedText(new Date('2026-10-27T05:17:00Z'), now, tz)).toBe('Today 09:17');
    expect(receivedText(new Date('2026-10-26T12:40:00Z'), now, tz)).toBe('Yesterday 16:40');
    expect(receivedText(new Date('2026-10-22T06:00:00Z'), now, tz)).toBe('Thu 22 Oct');
    // 23:30 UTC on the 26th is already the 27th in Dubai.
    expect(receivedText(new Date('2026-10-26T23:30:00Z'), now, tz)).toBe('Today 03:30');
    expect(receivedShort(new Date('2026-10-27T05:17:00Z'), now, tz)).toBe('received 09:17');
    expect(receivedShort(new Date('2026-10-22T06:00:00Z'), now, tz)).toBe('received 22 Oct');
  });
});

describe('the checks and where the numbers come from (InvoiceDetail)', () => {
  it('lists what failed first, with its finding in bold, then what passed', () => {
    expect(checkLines(checks, 5)).toEqual([
      {
        status: 'fail',
        lead: "Total doesn't add up.",
        text: 'Printed total AED 5,478.50; lines and VAT add up to AED 3,328.50',
      },
      { status: 'warn', lead: null, text: 'Waiting time at port is not in the quote' },
      { status: 'pass', lead: null, text: 'VAT at 5% is correct' },
      { status: 'pass', lead: null, text: 'Supplier tax number present, valid format' },
      { status: 'pass', lead: null, text: 'No duplicate found' },
    ]);
    // A check that did not run is left out, not shown as passed.
    expect(checkLines([checks[3]!], 5)).toEqual([{ status: 'pass', lead: null, text: 'No duplicate found' }]);
    const trn: CheckRow = { kind: 'invoice_trn', result: 'fail', message: 'No TRN', details: {} };
    expect(checkLines([trn], 5)[0]).toMatchObject({ lead: 'Tax number missing.' });
  });

  it('quotes the reading, the total marked when it failed; de-duplicated; page given', () => {
    const field = (quote: string | null, page = 1) => ({
      value: 1,
      confidence: 0.9,
      source: { quote, page },
    });
    const extracted = {
      lines: [
        {
          description: field('HAULAGE'),
          amount: field('HAULAGE JEBEL ALI - AL QUOZ 2 x 1,200.00 = 2,400.00'),
        },
        { description: field('WAITING TIME AT PORT 4 HRS x 150.00 = 600.00'), amount: field(null) },
      ],
      vatTotal: field('VAT 5% 158.50'),
      total: field('TOTAL AED 5,478.50'),
    };
    const invoice = { lines, currency: 'AED', vatMinor: 15_850, totalMinor: 547_850 };
    expect(numberSource(extracted, invoice, true)).toEqual({
      label: 'Invoice PDF · page 1',
      lines: [
        { text: 'HAULAGE JEBEL ALI - AL QUOZ 2 x 1,200.00 = 2,400.00', marked: false },
        { text: 'WAITING TIME AT PORT 4 HRS x 150.00 = 600.00', marked: false },
        { text: 'VAT 5% 158.50', marked: false },
        { text: 'TOTAL AED 5,478.50', marked: true },
      ],
    });
    expect(numberSource(extracted, invoice, false)?.lines.at(-1)?.marked).toBe(false);
  });

  it('without quotes: the lines as read, labelled so', () => {
    const invoice = { lines, currency: 'AED', vatMinor: 15_850, totalMinor: 547_850 };
    expect(numberSource(null, invoice, true)).toEqual({
      label: 'As read from the invoice',
      lines: [
        { text: 'Haulage Jebel Ali → Al Quoz 2 × 1,200.00 = 2,400.00', marked: false },
        { text: 'Waiting time at port 4 h × 150.00 = 600.00', marked: false },
        { text: 'Port gate pass 2 × 85.00 = 170.00', marked: false },
        { text: 'VAT 158.50', marked: false },
        { text: 'Total AED 5,478.50', marked: true },
      ],
    });
    expect(
      numberSource(null, { lines: [], currency: 'AED', vatMinor: null, totalMinor: null }, false),
    ).toBeNull();
  });
});
