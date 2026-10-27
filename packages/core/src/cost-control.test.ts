import { describe, expect, it } from 'vitest';
import {
  expectedCostOf,
  moneyReviewDue,
  quoteLineCode,
  reviewShipmentMoney,
  type BilledItem,
  type CostItem,
} from './cost-control';

// The Cost Controller's rules (02 §3.10): unbilled items, above-quote costs, the margin floor on the
// markup basis (D2), all-in inclusions, disbursements, FX and credit notes.

const fx = { base: 'AED', rates: { USD: 3.6725 }, updatedAt: null };
const cost = (code: string | null, amountMinor: number, over: Partial<CostItem> = {}): CostItem => ({
  chargeCode: code,
  description: code ?? 'Unknown',
  amountMinor,
  currency: 'AED',
  credit: false,
  ref: 'INV-1',
  ...over,
});
const billed = (code: string | null, amountMinor: number, currency = 'AED'): BilledItem => ({
  chargeCode: code,
  description: code ?? 'Line',
  amountMinor,
  currency,
});
const review = (over: Partial<Parameters<typeof reviewShipmentMoney>[0]>) =>
  reviewShipmentMoney({
    costs: [],
    billed: [],
    quoted: null,
    includedCodes: [],
    floorPercent: 10,
    fx,
    unbilledMinimumMinor: 5_000,
    expectedCostThreshold: { amountMinor: 10_000, percent: 2 },
    ...over,
  });

describe('shipment money (02 §3.10)', () => {
  it('KCS-10305: AED 600 of waiting time never billed is an unbilled item', () => {
    const r = review({
      costs: [cost('TRANSPORT_LOCAL', 120_000), cost('WAITING', 60_000, { description: 'Waiting time 4 h' })],
      billed: [billed('TRANSPORT_LOCAL', 145_000)],
      includedCodes: ['TRANSPORT_LOCAL'],
    });
    expect(r.unbilled).toEqual([
      { chargeCode: 'WAITING', description: 'Waiting time 4 h', amountMinor: 60_000, refs: ['INV-1'] },
    ]);
    expect(r).toMatchObject({ costTotalMinor: 180_000, billedTotalMinor: 145_000, marginMinor: -35_000 });
    expect(r.belowFloor).toBe(true);
  });

  it('an all-in quote that included the cost never produces an unbilled item', () => {
    const r = review({
      costs: [cost('FREIGHT', 300_000), cost('STORAGE', 40_000)],
      billed: [billed('FREIGHT', 400_000)],
      includedCodes: ['FREIGHT', 'STORAGE'],
    });
    expect(r.unbilled).toEqual([]);
  });

  it('a cost below the minimum, or one of a kind not billed on, is not flagged', () => {
    const r = review({
      costs: [cost('STORAGE', 4_000), cost('THC', 90_000)],
      billed: [billed('FREIGHT', 200_000)],
    });
    expect(r.unbilled).toEqual([]);
  });

  it('a credit note nets the cost, and USD costs are converted', () => {
    const r = review({
      costs: [
        cost('STORAGE', 100_000),
        cost('STORAGE', 100_000, { credit: true, ref: 'CN-1' }),
        cost('FREIGHT', 100_000, { currency: 'USD' }),
      ],
      billed: [billed('FREIGHT', 500_000)],
    });
    expect(r.unbilled).toEqual([]);
    expect(r.costTotalMinor).toBe(367_250);
  });

  it('a carrier charge above the quoted cost line beyond the threshold is above quote', () => {
    const r = review({
      costs: [cost('FREIGHT', 520_000), cost('THC', 50_500)],
      billed: [billed('FREIGHT', 650_000)],
      quoted: [
        { chargeCode: 'FREIGHT', costMinor: 475_000, currency: 'AED' },
        { chargeCode: 'THC', costMinor: 50_000, currency: 'AED' },
      ],
    });
    expect(r.aboveQuote).toEqual([
      { chargeCode: 'FREIGHT', quotedMinor: 475_000, actualMinor: 520_000, differenceMinor: 45_000 },
    ]);
  });

  it('markup on cost and gross margin on billing (D2); disbursements at cost do not lower the markup', () => {
    const r = review({
      costs: [cost('FREIGHT', 100_000), cost('CUSTOMS_DECL_FEE', 100_000)],
      billed: [billed('FREIGHT', 111_000), billed('CUSTOMS_DECL_FEE', 100_000)],
    });
    expect(r.markupPercent).toBe(5.5);
    expect(r.grossMarginPercent).toBe(5.2);
    // 11% on the forwarder's own cost: above the 10% floor.
    expect(r.belowFloor).toBe(false);
  });

  it('nothing billed yet: no margin judgement', () => {
    expect(review({ costs: [cost('FREIGHT', 100_000)] }).belowFloor).toBe(false);
  });
});

describe('when the money is judged', () => {
  const now = new Date('2026-10-27T06:00:00Z');
  const day = 86_400_000;
  it.each<[string, Parameters<typeof moneyReviewDue>[0], boolean]>([
    ['closed', { stage: 'closed', customerInvoiced: false, deliveredAt: null, now }, true],
    ['invoiced', { stage: 'delivered', customerInvoiced: true, deliveredAt: now, now }, true],
    [
      'invoiced while in transit',
      { stage: 'in_transit', customerInvoiced: true, deliveredAt: null, now },
      false,
    ],
    [
      'delivered 7 days ago',
      { stage: 'delivered', customerInvoiced: false, deliveredAt: new Date(now.getTime() - 7 * day), now },
      true,
    ],
    [
      'delivered 3 days ago, not invoiced',
      { stage: 'delivered', customerInvoiced: false, deliveredAt: new Date(now.getTime() - 3 * day), now },
      false,
    ],
    ['in transit', { stage: 'in_transit', customerInvoiced: false, deliveredAt: null, now }, false],
  ])('%s', (_n, input, expected) => {
    expect(moneyReviewDue(input)).toBe(expected);
  });
});

describe('shipment money: the corners', () => {
  it('lines without a code, a quoted code never charged, and no cost at all', () => {
    const r = review({
      costs: [cost(null, 50_000)],
      billed: [billed(null, 60_000)],
      quoted: [{ chargeCode: 'THC', costMinor: 40_000, currency: 'AED' }],
    });
    expect(r.aboveQuote).toEqual([]);
    expect(r.costTotalMinor).toBe(50_000);
    const empty = review({ costs: [], billed: [billed('FREIGHT', 10_000)] });
    expect(empty.markupPercent).toBeNull();
    expect(empty.belowFloor).toBe(false);
    expect(review({}).grossMarginPercent).toBeNull();
  });

  it('only disbursements: nothing of our own to judge', () => {
    const r = review({
      costs: [cost('CUSTOMS_DECL_FEE', 100_000)],
      billed: [billed('CUSTOMS_DECL_FEE', 100_000)],
    });
    expect(r.belowFloor).toBe(false);
  });
});

describe('quote line codes', () => {
  it('freight and its surcharges are FREIGHT; local charges keep their code; unknown codes are none', () => {
    const codes = ['FREIGHT', 'THC', 'DO'];
    expect(quoteLineCode('FRT', codes)).toBe('FREIGHT');
    expect(quoteLineCode('fsc', codes)).toBe('FREIGHT');
    expect(quoteLineCode('THC', codes)).toBe('THC');
    expect(quoteLineCode('XYZ', codes)).toBeNull();
  });
});

describe('the expected cost of a quote option (B158)', () => {
  const codes = ['FREIGHT', 'THC', 'DOC'];
  const engine = {
    currency: 'AED',
    lines: [
      { code: 'FRT', label: 'Sea freight', costMinor: 600_000, sellMinor: 690_000 },
      { code: 'BAF', label: 'BAF', costMinor: 50_000, sellMinor: 57_500 },
      { code: 'THC', label: 'Terminal handling', costMinor: 95_000, sellMinor: 109_250 },
      { code: 'PARTNER', label: 'Delivery by Gulf Line', costMinor: 120_000, sellMinor: 138_000 },
      { code: 'THC', label: 'Bad line', costMinor: 'x' },
    ],
  };

  it.each<[string, Record<string, unknown> | null, ReturnType<typeof expectedCostOf>]>([
    // Engine lines: freight and its surcharges summed as FREIGHT, local charges by code, the rest by label.
    [
      'an engine-priced option',
      engine,
      [
        { chargeCode: 'FREIGHT', description: 'Sea freight', amountMinor: 650_000, currency: 'AED' },
        { chargeCode: 'THC', description: 'Terminal handling', amountMinor: 95_000, currency: 'AED' },
        { chargeCode: null, description: 'Delivery by Gulf Line', amountMinor: 120_000, currency: 'AED' },
      ],
    ],
    // Cost lines, as imported or seeded, win over the engine's.
    [
      'an option with cost lines',
      {
        ...engine,
        costLines: [
          { chargeCode: 'TRANSPORT_LOCAL', description: 'Haulage', amountMinor: 240_000, currency: 'AED' },
        ],
      },
      [{ chargeCode: 'TRANSPORT_LOCAL', description: 'Haulage', amountMinor: 240_000, currency: 'AED' }],
    ],
    [
      'cost lines without a currency are in the base currency',
      { costLines: [{ description: 'Gate pass', amountMinor: 17_000 }, { description: 'No amount' }] },
      [{ chargeCode: null, description: 'Gate pass', amountMinor: 17_000, currency: 'AED' }],
    ],
    ['no lines at all', { label: 'Option A' }, []],
    ['no option', null, []],
  ])('%s', (_name, option, expected) => {
    expect(expectedCostOf(option, codes, 'AED')).toEqual(expected);
  });
});
