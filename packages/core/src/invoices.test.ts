import { describe, expect, it } from 'vitest';
import {
  checkArithmetic,
  categoryKinds,
  FLAG_CATEGORIES,
  flagCategory,
  checkCurrency,
  checkDuplicate,
  checkExpectedCost,
  checkInvoice,
  checkTrn,
  checkVat,
  invoiceStatus,
  moneyAtStake,
  normalizeInvoiceNumber,
  normalizeTrn,
  toBase,
  type InvoiceInput,
  type InvoiceLineInput,
} from './invoices';
import { DEFAULT_RULES } from './rules';

const t = DEFAULT_RULES.invoices;
const line = (
  description: string,
  quantity: number,
  unitPrice: number,
  vatRate: number | null,
  chargeCode: string | null = null,
): InvoiceLineInput => {
  const amountMinor = Math.round(quantity * unitPrice * 100);
  return {
    description,
    quantity,
    unitPriceMinor: Math.round(unitPrice * 100),
    amountMinor,
    vatRate,
    vatMinor: vatRate === null ? null : Math.round((amountMinor * vatRate) / 100),
    chargeCode,
  };
};
const invoice = (over: Partial<InvoiceInput> = {}): InvoiceInput => {
  const lines = over.lines ?? [line('Haulage', 1, 1000, 5, 'TRANSPORT_LOCAL')];
  const subtotal = lines.reduce((s, l) => s + l.amountMinor, 0);
  const vat = lines.reduce((s, l) => s + (l.vatMinor ?? 0), 0);
  return {
    supplier: { id: 's1', country: 'AE', trn: '100234567800003', usualCurrency: null },
    trn: '100234567800003',
    invoiceNumber: 'INV-1',
    invoiceDate: '2026-10-26',
    currency: 'AED',
    documentKind: 'invoice',
    subtotalMinor: subtotal,
    vatMinor: vat,
    totalMinor: subtotal + vat,
    fileSha256: null,
    ...over,
    lines,
  };
};

// INV-20931 (09-demo §1.6): lines 3,170.00 + VAT 158.50 = 3,328.50; printed 5,478.50.
const inv20931 = invoice({
  invoiceNumber: 'INV-20931',
  lines: [
    line('Haulage Jebel Ali → Al Quoz', 2, 1200, 5, 'TRANSPORT_LOCAL'),
    line('Waiting time at port', 4, 150, 5, 'WAITING'),
    line('Port gate pass', 2, 85, 5, 'PORT_FEES'),
  ],
  totalMinor: 547_850,
});

describe('checkArithmetic', () => {
  it('INV-20931: AED 2,150 too high, correct total AED 3,328.50', () => {
    expect(checkArithmetic(inv20931, t)).toMatchObject({
      result: 'fail',
      message: 'Printed total AED 5,478.50; lines and VAT add up to AED 3,328.50',
      details: { correctTotalMinor: 332_850, differenceMinor: 215_000, amountAtStakeMinor: 215_000 },
    });
  });

  it('a few fils of VAT rounding pass (edge 35); a discount line is included (edge 36)', () => {
    expect(checkArithmetic(invoice({ totalMinor: 105_001 }), t).result).toBe('pass');
    const withDiscount = invoice({ lines: [line('Haulage', 1, 1000, 5), line('Discount', 1, -100, 5)] });
    expect(checkArithmetic(withDiscount, t)).toMatchObject({
      result: 'pass',
      details: { linesMinor: 90_000 },
    });
  });

  it('a line whose quantity × price is not its amount', () => {
    const bad = invoice({ lines: [{ ...line('Gate pass', 2, 85, 5), amountMinor: 18_000, vatMinor: 900 }] });
    expect(checkArithmetic({ ...bad, totalMinor: 18_900, subtotalMinor: 18_000 }, t)).toMatchObject({
      result: 'fail',
      message: 'Gate pass: 2 × AED 85.00 = AED 170.00, the invoice says AED 180.00',
    });
  });

  it('lines against the subtotal; no total printed', () => {
    expect(checkArithmetic(invoice({ subtotalMinor: 90_000, totalMinor: 105_000 }), t)).toMatchObject({
      result: 'fail',
    });
    expect(checkArithmetic(invoice({ totalMinor: null }), t)).toMatchObject({ result: 'warn' });
  });
});

describe('checkVat (UAE country pack)', () => {
  it('standard 5% on local services is correct', () => {
    expect(checkVat(inv20931, t)).toMatchObject({ result: 'pass', message: 'VAT 5% correct' });
  });

  it('VAT on a zero-rated line fails', () => {
    const v = checkVat(invoice({ lines: [line('Ocean freight', 1, 7270, 5, 'FREIGHT')] }), t);
    expect(v).toMatchObject({
      result: 'fail',
      message: 'VAT 5% charged on Ocean freight, which is zero-rated',
    });
    expect(v.details.vatAtRiskMinor).toBe(36_350);
  });

  it('no VAT on a standard-rated line fails; a wrong VAT amount fails', () => {
    expect(checkVat(invoice({ lines: [line('Haulage', 1, 1000, 0, 'TRANSPORT_LOCAL')] }), t).message).toBe(
      'No VAT on Haulage, which is standard-rated (5%)',
    );
    expect(
      checkVat(invoice({ lines: [{ ...line('Haulage', 1, 1000, 5), vatMinor: 4_000 }] }), t).result,
    ).toBe('fail');
  });

  it('VAT only in the total is checked against the standard-rated lines', () => {
    const lines = [line('Haulage', 1, 1000, null, 'TRANSPORT_LOCAL'), line('THC', 1, 950, null, 'THC')];
    expect(checkVat(invoice({ lines, vatMinor: 5_000 }), t).result).toBe('pass');
    expect(checkVat(invoice({ lines, vatMinor: 9_750 }), t)).toMatchObject({
      result: 'fail',
      message: 'VAT should be AED 50.00, the invoice says AED 97.50',
    });
  });

  it('a foreign supplier without VAT passes (edge 37); charging UAE VAT warns', () => {
    const foreign = {
      supplier: { id: 's2', country: 'DE', trn: null, usualCurrency: 'EUR' },
      trn: null,
      currency: 'EUR',
    };
    expect(
      checkVat(invoice({ ...foreign, lines: [line('Origin handling', 1, 420, null)], vatMinor: null }), t)
        .result,
    ).toBe('pass');
    expect(checkVat(invoice({ ...foreign, lines: [line('Origin handling', 1, 420, 5)] }), t).result).toBe(
      'warn',
    );
  });
});

describe('checkTrn', () => {
  it('INV-5521: a UAE tax invoice without TRN fails, VAT at risk', () => {
    const v = checkTrn(
      invoice({
        trn: null,
        supplier: { id: 'd', country: 'AE', trn: null, usualCurrency: null },
        lines: [line('Warehouse handling', 1, 4600, 5)],
      }),
      t,
    );
    expect(v).toMatchObject({
      result: 'fail',
      message: 'Tax invoice without the supplier TRN',
      details: { vatAtRiskMinor: 23_000 },
    });
  });

  it('spaces and dashes are normalised (edge 38); wrong length fails; another prefix warns', () => {
    expect(checkTrn(invoice({ trn: '100-2345-6780-0003' }), t)).toMatchObject({
      result: 'pass',
      message: 'Present, valid format',
    });
    expect(checkTrn(invoice({ trn: '1002345' }), t).result).toBe('fail');
    expect(
      checkTrn(
        invoice({
          trn: '300234567800003',
          supplier: { id: 's', country: 'AE', trn: null, usualCurrency: null },
        }),
        t,
      ).result,
    ).toBe('warn');
    expect(checkTrn(invoice({ trn: '100234567800099' }), t).message).toContain('differs');
  });

  it('a foreign supplier needs none; a UAE invoice without VAT needs none', () => {
    expect(
      checkTrn(
        invoice({ trn: null, supplier: { id: 'x', country: 'CN', trn: null, usualCurrency: null } }),
        t,
      ).message,
    ).toBe('Not needed (foreign supplier)');
    expect(
      checkTrn(
        invoice({
          trn: null,
          supplier: { id: 'x', country: 'AE', trn: null, usualCurrency: null },
          lines: [line('THC', 1, 950, 0)],
        }),
        t,
      ).result,
    ).toBe('pass');
  });
});

describe('checkDuplicate', () => {
  const sino = invoice({
    invoiceNumber: 'INV-77318',
    currency: 'USD',
    invoiceDate: '2026-10-15',
    lines: [line('Origin handling', 1, 860, null), line('Docs', 1, 380, null)],
    vatMinor: 0,
  });

  it('INV-77318 vs INV-77310: same total, a day apart, one digit away; the whole invoice at stake', () => {
    const v = checkDuplicate(
      sino,
      [
        {
          id: 'e',
          invoiceNumber: 'INV-77310',
          invoiceDate: '2026-10-14',
          totalMinor: 124_000,
          currency: 'USD',
          fileSha256: null,
        },
      ],
      t,
    );
    expect(v).toMatchObject({
      result: 'fail',
      message: 'Possible duplicate of INV-77310',
      details: { amountAtStakeMinor: 455_390 },
    });
  });

  it('the same number in another format (edge 40), or the same file', () => {
    expect(
      checkDuplicate(
        sino,
        [
          {
            id: 'e',
            invoiceNumber: '77318',
            invoiceDate: null,
            totalMinor: 1,
            currency: 'USD',
            fileSha256: null,
          },
        ],
        t,
      ).result,
    ).toBe('fail');
    expect(
      checkDuplicate(
        { ...sino, fileSha256: 'abc' },
        [
          {
            id: 'e',
            invoiceNumber: 'X',
            invoiceDate: null,
            totalMinor: 1,
            currency: 'USD',
            fileSha256: 'abc',
          },
        ],
        t,
      ).result,
    ).toBe('fail');
  });

  it('a different total or a date beyond 3 days is not a duplicate', () => {
    const e = {
      id: 'e',
      invoiceNumber: 'INV-77310',
      invoiceDate: '2026-10-14',
      totalMinor: 124_000,
      currency: 'USD',
      fileSha256: null,
    };
    expect(checkDuplicate(sino, [{ ...e, totalMinor: 124_100 }], t)).toMatchObject({
      result: 'pass',
      message: 'None found',
    });
    expect(checkDuplicate(sino, [{ ...e, invoiceDate: '2026-10-01' }], t).result).toBe('pass');
  });

  it('normalizeInvoiceNumber', () => {
    expect(normalizeInvoiceNumber('INV-077318')).toBe('77318');
    expect(normalizeInvoiceNumber('inv 77318')).toBe('77318');
    expect(normalizeInvoiceNumber('Tax Invoice No. 0042')).toBe('42');
    expect(normalizeInvoiceNumber(null)).toBe('');
  });
});

describe('checkExpectedCost', () => {
  const quote = [
    { chargeCode: 'TRANSPORT_LOCAL', description: 'Haulage', amountMinor: 240_000, currency: 'AED' },
    { chargeCode: 'PORT_FEES', description: 'Gate pass', amountMinor: 17_000, currency: 'AED' },
  ];

  it('INV-20931 against Q-1101: as quoted, waiting time not in the quote (bill it to the customer?)', () => {
    const v = checkExpectedCost(inv20931, quote, t)!;
    expect(v).toMatchObject({
      result: 'warn',
      message: 'Waiting time at port is not in the quote: bill it to the customer?',
    });
    expect((v.details.lines as Array<{ verdict: string }>).map((l) => l.verdict)).toEqual([
      'as_quoted',
      'not_in_quote',
      'as_quoted',
    ]);
    expect(v.details.unbilled).toEqual([{ index: 1, amountMinor: 60_000, chargeCode: 'WAITING' }]);
  });

  it('AEJEA-55120: AED 640 above the quoted cost', () => {
    const msc = invoice({
      lines: [line('Ocean freight', 1, 7270, 0, 'FREIGHT'), line('THC 40ft', 2, 950, 0, 'THC')],
    });
    const v = checkExpectedCost(
      msc,
      [
        { chargeCode: 'FREIGHT', description: 'Freight', amountMinor: 663_000, currency: 'AED' },
        { chargeCode: 'THC', description: 'THC', amountMinor: 190_000, currency: 'AED' },
      ],
      t,
    )!;
    expect(v).toMatchObject({
      result: 'fail',
      message: 'AED 640.00 above the quoted cost',
      details: { amountAtStakeMinor: 64_000 },
    });
  });

  it('INV-3307: a line charged twice is a totals issue, with or without a quote', () => {
    const port = invoice({
      lines: [
        line('Delivery order fee', 1, 450, 0, 'DO'),
        line('Delivery order extension', 1, 970, 0, 'DO'),
        line('Delivery order extension', 1, 970, 0, 'DO'),
      ],
    });
    expect(checkArithmetic(port, t)).toMatchObject({
      kind: 'invoice_arithmetic',
      result: 'fail',
      message: 'Delivery order extension charged twice (AED 970.00)',
      details: { amountAtStakeMinor: 97_000, correctTotalMinor: 142_000 },
    });
  });

  it('within the threshold is as quoted; no quote and nothing repeated gives no row', () => {
    const near = invoice({ lines: [line('Haulage', 1, 2450, 5, 'TRANSPORT_LOCAL')] });
    expect(checkExpectedCost(near, quote.slice(0, 1), t)).toMatchObject({
      result: 'pass',
      message: 'As quoted',
    });
    expect(checkExpectedCost(near, null, t)).toBeNull();
    expect(checkExpectedCost(near, [], t)).toBeNull();
  });
});

describe('checkInvoice, status and money at stake (D14)', () => {
  it('INV-20931 is flagged with AED 2,150 at stake and no VAT at risk', () => {
    const checks = checkInvoice({ invoice: inv20931, earlier: [], expected: null, rules: DEFAULT_RULES });
    expect(checks.map((c) => [c.kind, c.result])).toEqual([
      ['invoice_arithmetic', 'fail'],
      ['invoice_vat', 'pass'],
      ['invoice_trn', 'pass'],
      ['invoice_duplicate', 'pass'],
    ]);
    expect(invoiceStatus(inv20931, checks)).toBe('flagged');
    expect(moneyAtStake(checks)).toEqual({ flaggedMinor: 215_000, vatAtRiskMinor: 0 });
  });

  it('a clean invoice is ready to post; a proforma is never posted; a credit note is checked like a bill', () => {
    const clean = invoice();
    expect(
      invoiceStatus(
        clean,
        checkInvoice({ invoice: clean, earlier: [], expected: null, rules: DEFAULT_RULES }),
      ),
    ).toBe('ready_to_post');
    expect(invoiceStatus({ ...clean, documentKind: 'proforma' }, [])).toBe('rejected');
    const credit = invoice({
      documentKind: 'credit_note',
      lines: [line('Haulage refund', 1, -1000, 5, 'TRANSPORT_LOCAL')],
    });
    expect(
      checkInvoice({ invoice: credit, earlier: [], expected: null, rules: DEFAULT_RULES }).every(
        (c) => c.result === 'pass',
      ),
    ).toBe(true);
  });

  it('currency warnings', () => {
    expect(
      checkCurrency(
        invoice({ supplier: { id: 's', country: 'AE', trn: null, usualCurrency: 'AED' }, currency: 'USD' }),
        null,
      )?.result,
    ).toBe('warn');
    expect(checkCurrency(invoice(), 'USD')?.message).toBe('Billed in AED; the quoted cost is in USD');
    expect(checkCurrency(invoice(), null)).toBeNull();
  });
});

describe('invoice checks: more shapes', () => {
  it('an unknown currency stays as is; lines without quantity are not multiplied', () => {
    const v = checkArithmetic(
      invoice({
        currency: 'XYZ',
        lines: [{ ...line('Lump sum', 1, 100, null), quantity: null }],
        vatMinor: null,
        totalMinor: 20_000,
      }),
      t,
    );
    expect(v).toMatchObject({ result: 'fail', details: { amountAtStakeMinor: 10_000 } });
  });

  it('VAT on a government fee is outside VAT', () => {
    expect(
      checkVat(invoice({ lines: [line('Customs declaration fee', 1, 120, 5, 'CUSTOMS_DECL_FEE')] }), t)
        .message,
    ).toBe('VAT 5% charged on Customs declaration fee, which is outside VAT');
  });

  it('a line below the quote, and a small line not in the quote without a billing hint', () => {
    const quote = [
      { chargeCode: 'TRANSPORT_LOCAL', description: 'Haulage', amountMinor: 300_000, currency: 'AED' },
    ];
    expect(
      checkExpectedCost(invoice({ lines: [line('Haulage', 1, 1000, 5, 'TRANSPORT_LOCAL')] }), quote, t),
    ).toMatchObject({ result: 'pass' });
    const small = checkExpectedCost(
      invoice({
        lines: [line('Haulage', 1, 3000, 5, 'TRANSPORT_LOCAL'), line('Token fee', 1, 20, 5, 'PORT_FEES')],
      }),
      quote,
      t,
    )!;
    expect(small.message).toBe('Token fee is not in the quote');
    expect(small.details.unbilled).toEqual([]);
  });

  it('a duplicate without a number or total still names what it found', () => {
    const v = checkDuplicate(
      invoice({ invoiceNumber: null, totalMinor: null, fileSha256: 'h' }),
      [
        {
          id: 'e',
          invoiceNumber: null,
          invoiceDate: null,
          totalMinor: null,
          currency: 'AED',
          fileSha256: 'h',
        },
      ],
      t,
    );
    expect(v).toMatchObject({
      message: 'Possible duplicate of an earlier invoice',
      details: { amountAtStakeMinor: 0 },
    });
  });

  it('money at stake ignores passes and rows without amounts', () => {
    expect(
      moneyAtStake([
        { result: 'pass', details: { amountAtStakeMinor: 5 } },
        { result: 'fail', details: {} },
      ]),
    ).toEqual({ flaggedMinor: 0, vatAtRiskMinor: 0 });
  });

  it('the TRN check reads the line VAT when no VAT total is printed', () => {
    expect(
      checkTrn(
        invoice({
          trn: null,
          vatMinor: null,
          supplier: { id: 'd', country: 'AE', trn: null, usualCurrency: null },
        }),
        t,
      ).result,
    ).toBe('fail');
  });
});

describe('flagCategory', () => {
  it('names the first failing check in the order totals, VAT, duplicate, above quote', () => {
    expect(flagCategory([])).toBeNull();
    expect(flagCategory([{ kind: 'invoice_arithmetic', result: 'pass' }])).toBeNull();
    expect(
      flagCategory([
        { kind: 'invoice_vs_expected_cost', result: 'fail' },
        { kind: 'invoice_trn', result: 'fail' },
      ]),
    ).toBe('vat');
    expect(
      flagCategory([
        { kind: 'invoice_duplicate', result: 'fail' },
        { kind: 'invoice_arithmetic', result: 'fail' },
      ]),
    ).toBe('totals');
    expect(flagCategory([{ kind: 'invoice_vs_expected_cost', result: 'fail' }])).toBe('above_quote');
    expect(flagCategory([{ kind: 'invoice_currency', result: 'warn' }])).toBeNull();
  });

  it('categoryKinds agrees with flagCategory for every category', () => {
    expect(categoryKinds('totals')).toEqual({ kinds: ['invoice_arithmetic'], earlier: [] });
    expect(categoryKinds('vat')).toEqual({
      kinds: ['invoice_vat', 'invoice_trn'],
      earlier: ['invoice_arithmetic'],
    });
    expect(categoryKinds('above_quote').earlier).toHaveLength(4);
    for (const category of FLAG_CATEGORIES) {
      const { kinds, earlier } = categoryKinds(category);
      for (const kind of kinds) expect(flagCategory([{ kind, result: 'fail' }])).toBe(category);
      for (const kind of earlier) expect(flagCategory([{ kind, result: 'fail' }])).not.toBe(category);
    }
  });
});

describe('review fixes (M7)', () => {
  it('a missing invoice number fails, unless the file itself is a known copy', () => {
    expect(checkDuplicate(invoice({ invoiceNumber: null }), [], t)).toMatchObject({
      result: 'fail',
      message: 'No invoice number: ask the supplier for one',
    });
    expect(checkDuplicate(invoice({ invoiceNumber: '  ' }), [], t).result).toBe('fail');
  });

  it('Arabic-Indic digits normalise in TRNs and invoice numbers', () => {
    expect(normalizeTrn('١٠٠٢٣٤٥٦٧٨٠٠٠٠٣')).toBe('100234567800003');
    expect(normalizeInvoiceNumber('INV-٢٠٩٣١')).toBe('20931');
    expect(checkTrn(invoice({ trn: '١٠٠٢٣٤٥٦٧٨٠٠٠٠٣' }), t).result).toBe('pass');
  });

  it('converts across minor-unit sizes and flags a currency without a rate', () => {
    const fx = { ...t.fx, rates: { ...t.fx.rates, KWD: 11.95 } };
    // KWD 1.000 (1,000 fils) is AED 11.95 (1,195 fils of AED).
    expect(toBase(1_000, 'KWD', fx)).toBe(1_195);
    expect(toBase(10_000, 'USD', t.fx)).toBe(36_725);
    expect(checkCurrency(invoice({ currency: 'EUR' }), null, t.fx)).toMatchObject({
      result: 'fail',
      message: 'No exchange rate for EUR: add it in Settings › Invoices',
    });
    expect(checkCurrency(invoice({ currency: 'USD' }), null, t.fx)).toBeNull();
  });

  it('an unknown supplier charging VAT in AED needs a TRN (not "foreign")', () => {
    const unknown = invoice({
      supplier: { id: null, country: null, trn: null, usualCurrency: null },
      trn: null,
    });
    expect(checkTrn(unknown, t)).toMatchObject({
      result: 'fail',
      message: 'Tax invoice without the supplier TRN',
    });
    const titled = invoice({
      supplier: { id: null, country: null, trn: null, usualCurrency: null },
      trn: null,
      currency: 'USD',
      isTaxInvoice: true,
    });
    expect(checkTrn(titled, t).result).toBe('fail');
    const foreign = invoice({
      supplier: { id: null, country: 'CN', trn: null, usualCurrency: null },
      trn: null,
      currency: 'USD',
      lines: [line('Origin handling', 1, 500, null, 'ORIGIN_HANDLING')],
    });
    expect(checkTrn(foreign, t)).toMatchObject({ result: 'pass', message: 'Not needed (foreign supplier)' });
  });

  it('a credit note’s negative VAT still needs the TRN; it is not compared with the quote', () => {
    const credit = invoice({
      documentKind: 'credit_note',
      trn: null,
      lines: [
        {
          ...line('Haulage', 1, 1000, 5, 'TRANSPORT_LOCAL'),
          amountMinor: -100_000,
          vatMinor: -5_000,
          unitPriceMinor: -100_000,
        },
      ],
      subtotalMinor: -100_000,
      vatMinor: -5_000,
      totalMinor: -105_000,
    });
    expect(checkTrn(credit, t).result).toBe('fail');
    expect(
      checkExpectedCost(
        credit,
        [{ chargeCode: 'TRANSPORT_LOCAL', description: 'Haulage', amountMinor: 100_000, currency: 'AED' }],
        t,
      ),
    ).toBeNull();
  });

  it('printed subtotal, VAT and total agree but the lines fall short: a line may be missing, no corrected total', () => {
    const missingLine = invoice({ subtotalMinor: 150_000, vatMinor: 7_500, totalMinor: 157_500 });
    expect(checkArithmetic(missingLine, t)).toMatchObject({
      result: 'fail',
      message: 'Lines add up to AED 1,000.00; the subtotal says AED 1,500.00 (a line may be missing)',
      details: { correctTotalMinor: null, amountAtStakeMinor: 50_000 },
    });
  });

  it('a real gap is reported before a repeated line', () => {
    const both = invoice({
      lines: [
        line('Delivery order extension', 1, 970, 0, 'DO'),
        line('Delivery order extension', 1, 970, 0, 'DO'),
      ],
      subtotalMinor: 194_000,
      vatMinor: 0,
      totalMinor: 300_000,
    });
    expect(checkArithmetic(both, t)).toMatchObject({
      details: { differenceMinor: 106_000, correctTotalMinor: 194_000 },
    });
  });
});

describe('cost already billed on the shipment (B152)', () => {
  const quote = [
    { chargeCode: 'FREIGHT', description: 'Ocean freight', amountMinor: 1_000_000, currency: 'AED' },
    { chargeCode: 'THC', description: 'THC', amountMinor: 95_000, currency: 'AED' },
  ];
  const freight = (n: string, aed: number) =>
    invoice({ invoiceNumber: n, lines: [line('Ocean freight', 1, aed, 0, 'FREIGHT')] });
  const verdicts = (v: ReturnType<typeof checkExpectedCost>) =>
    (v!.details.lines as Array<{ verdict: string }>).map((l) => l.verdict);

  it.each<
    [string, Array<{ chargeCode: string | null; description: string; amountMinor: number }>, string, string]
  >([
    ['nothing billed yet: as quoted', [], 'pass', 'as_quoted'],
    // The same freight re-billed under an unrelated number: not "As quoted" twice.
    [
      'the freight already billed in full',
      [{ chargeCode: 'FREIGHT', description: 'Ocean freight', amountMinor: 1_000_000 }],
      'fail',
      'already_billed',
    ],
    // Billed a little under the quote first: what is left is within tolerance, so it is still billed.
    [
      'billed just under the quote',
      [{ chargeCode: 'FREIGHT', description: 'Sea freight', amountMinor: 995_000 }],
      'fail',
      'already_billed',
    ],
    // Half billed before: the other half is as quoted, a full amount again is above it.
    [
      'half billed before',
      [{ chargeCode: null, description: 'ocean  FREIGHT', amountMinor: 500_000 }],
      'fail',
      'above_quote',
    ],
    [
      'another charge billed: no effect',
      [{ chargeCode: 'THC', description: 'THC', amountMinor: 95_000 }],
      'pass',
      'as_quoted',
    ],
  ])('%s', (_name, billed, result, verdict) => {
    const v = checkExpectedCost(
      freight('SI/26/0098', 10_000),
      quote,
      t,
      billed.map((b) => ({ ...b, currency: 'AED', invoiceNumber: 'INV-5521' })),
    );
    expect(v?.result).toBe(result);
    expect(verdicts(v)).toEqual([verdict]);
  });

  it('names the earlier invoice and puts the line at stake', () => {
    const v = checkExpectedCost(freight('SI/26/0098', 10_000), quote, t, [
      {
        chargeCode: 'FREIGHT',
        description: 'Ocean freight',
        amountMinor: 1_000_000,
        currency: 'AED',
        invoiceNumber: 'INV-5521',
      },
    ])!;
    expect(v).toMatchObject({
      message: 'Ocean freight was already billed on INV-5521',
      details: { amountAtStakeMinor: 1_000_000 },
    });
  });

  it('a billed line without a number or a code is still billed; one matching nothing changes nothing', () => {
    const uncoded = invoice({
      invoiceNumber: 'SI-9',
      lines: [{ ...line('Ocean freight', 1, 10_000, 0), chargeCode: null }],
    });
    const v = checkExpectedCost(uncoded, quote, t, [
      {
        chargeCode: null,
        description: 'Ocean freight',
        amountMinor: 1_000_000,
        currency: 'AED',
        invoiceNumber: null,
      },
      {
        chargeCode: 'STORAGE',
        description: 'Storage',
        amountMinor: 50_000,
        currency: 'AED',
        invoiceNumber: 'X',
      },
    ])!;
    expect(v.message).toBe('Ocean freight was already billed on an earlier invoice');
  });

  it('the remaining half of a split bill is as quoted', () => {
    const v = checkExpectedCost(freight('SI-2', 5_000), quote, t, [
      {
        chargeCode: 'FREIGHT',
        description: 'Ocean freight',
        amountMinor: 500_000,
        currency: 'AED',
        invoiceNumber: 'SI-1',
      },
    ]);
    expect(v?.result).toBe('pass');
  });

  it('same supplier, same total, same shipment: a warning whatever the number', () => {
    const earlier = {
      id: 'e',
      invoiceNumber: 'INV-5521',
      invoiceDate: '2026-09-01',
      totalMinor: 1_000_000,
      currency: 'AED',
      fileSha256: null,
      shipmentId: 'sh-1',
    };
    const inv = { ...freight('SI/26/0098', 10_000), shipmentId: 'sh-1' };
    expect(checkDuplicate(inv, [earlier], t)).toMatchObject({
      result: 'warn',
      message: 'Same total as INV-5521 on this shipment: check it is not billed twice',
      details: { duplicateOf: 'INV-5521', duplicateOfId: 'e' },
    });
    expect(checkDuplicate({ ...inv, shipmentId: 'sh-2' }, [earlier], t).result).toBe('pass');
    expect(checkDuplicate(inv, [{ ...earlier, invoiceNumber: null }], t).message).toBe(
      'Same total as an earlier invoice on this shipment: check it is not billed twice',
    );
    expect(checkDuplicate({ ...inv, totalMinor: 999_900 }, [earlier], t).result).toBe('pass');
  });
});

describe('a currency that could not be read (B154)', () => {
  it.each<[string | null, string]>([
    ['Dollars', 'Currency "Dollars" not recognised: check it on the invoice'],
    [null, 'No currency on the invoice: check it'],
  ])('%s flags the invoice, never defaults to AED', (printed, message) => {
    const inv = invoice({ currencyUnread: { printed } });
    expect(checkCurrency(inv, null, t.fx)).toMatchObject({ result: 'fail', message });
    expect(
      invoiceStatus(inv, checkInvoice({ invoice: inv, earlier: [], expected: null, rules: DEFAULT_RULES })),
    ).toBe('flagged');
  });
});

describe('no false criticals (B155)', () => {
  it.each<[string, InvoiceLineInput[], string, string]>([
    // One haulage per container or truck is normal: a warning, not a critical totals issue.
    [
      'two identical haulage lines',
      [
        line('Haulage JEA to DIP', 1, 850, 5, 'TRANSPORT_LOCAL'),
        line('Haulage JEA to DIP', 1, 850, 5, 'TRANSPORT_LOCAL'),
      ],
      'warn',
      'Haulage JEA to DIP appears twice (AED 850.00): one per container or truck?',
    ],
    [
      'two identical THC lines',
      [line('THC 40ft', 1, 950, 0, 'THC'), line('THC 40ft', 1, 950, 0, 'THC')],
      'warn',
      'THC 40ft appears twice (AED 950.00): one per container or truck?',
    ],
    // The same amount with different quantities is two different charges.
    [
      'same amount, different quantities',
      [
        { ...line('Delivery order extension', 1, 970, 0, 'DO') },
        { ...line('Delivery order extension', 2, 485, 0, 'DO') },
      ],
      'warn',
      'Delivery order extension appears twice (AED 970.00): one per container or truck?',
    ],
    // INV-3307 stays a critical: a delivery order is one per bill of lading.
    [
      'the delivery order extension twice',
      [line('Delivery order extension', 1, 970, 0, 'DO'), line('Delivery order extension', 1, 970, 0, 'DO')],
      'fail',
      'Delivery order extension charged twice (AED 970.00)',
    ],
  ])('%s', (_name, lines, result, message) => {
    expect(checkArithmetic(invoice({ lines }), t)).toMatchObject({ result, message });
  });

  it('a repeated per-container line does not hide a real arithmetic error', () => {
    const lines = [
      line('THC 40ft', 1, 950, 0, 'THC'),
      line('THC 40ft', 1, 950, 0, 'THC'),
      { ...line('Inspection', 2, 300, 0, 'INSPECTION'), amountMinor: 90_000 },
    ];
    expect(checkArithmetic(invoice({ lines }), t).result).toBe('fail');
  });

  it.each<[string, number, number, number, string]>([
    // 480 × AED 1.855 = 890.40, the unit price read as 1.86 (fils): within half a fils per unit.
    ['a unit price finer than one fils', 480, 186, 89_040, 'pass'],
    ['a real line error is still caught', 480, 186, 88_000, 'fail'],
    ['a small quantity keeps one fils of tolerance', 1, 1_000, 1_001, 'pass'],
  ])('%s', (_name, quantity, unitPriceMinor, amountMinor, result) => {
    const l: InvoiceLineInput = {
      description: 'Air freight',
      quantity,
      unitPriceMinor,
      amountMinor,
      vatRate: 0,
      vatMinor: 0,
      chargeCode: 'FREIGHT',
    };
    expect(checkArithmetic(invoice({ lines: [l] }), t).result).toBe(result);
  });

  it.each<[string, number, string]>([
    // Freight (zero-rated) + an uncoded AED 200 line, VAT AED 10 at the total: 5% of the uncoded line.
    ['VAT on the uncoded line only', 1_000, 'pass'],
    // Nothing standard-rated is known for sure: a wrong-looking VAT is a warning, not a critical.
    ['VAT that fits no reading', 7_700, 'warn'],
    ['no VAT at all', 0, 'pass'],
  ])('VAT only at the total with an uncoded line: %s', (_name, vatMinor, result) => {
    const lines: InvoiceLineInput[] = [
      { ...line('Ocean freight', 1, 10_000, null, 'FREIGHT'), vatRate: null, vatMinor: null },
      { ...line('Misc', 1, 200, null, null), vatRate: null, vatMinor: null },
    ];
    expect(checkVat(invoice({ lines, vatMinor }), t).result).toBe(result);
  });
});
