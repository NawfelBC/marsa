import { describe, expect, it } from 'vitest';
import {
  airChargeable,
  lclChargeable,
  payloadWarning,
  pieceCm,
  roadChargeable,
  roundUpTo,
} from './chargeable';
import {
  applyMargin,
  buildOptions,
  bundleCostLines,
  chargeSides,
  containerLegs,
  containerSizeKey,
  convertMinor,
  costLines,
  doorScopeNotes,
  localChargeLines,
  marginFloor,
  marginRuleFor,
  markupPercent,
  marginRulesIn,
  presentOptions,
  quoteChecks,
  quoteValidUntil,
  type CostLine,
  type LocalCharge,
  type MarginRule,
  type PricingInput,
  PricingError,
  reviseToFloor,
} from './quote';
import { freightCharge, laneRates, surchargeCharges, type RateRow } from './rates';

// 09 §1.5: the Q-1194 rate rows exactly (D3) and the AEDXB air-export local charge.
const lufthansa: RateRow = {
  id: 'r-lh',
  mode: 'air',
  originCode: 'AEDXB',
  destinationCode: 'DEFRA',
  viaCode: null,
  carrierName: 'Lufthansa Cargo',
  service: 'direct',
  transitDays: 1,
  unit: 'per_kg',
  breaks: [
    { minQty: 0, priceMinor: 1580 },
    { minQty: 45, priceMinor: 1240 },
    { minQty: 100, priceMinor: 1060 },
    { minQty: 300, priceMinor: 920 },
    { minQty: 500, priceMinor: 890 },
    { minQty: 1000, priceMinor: 840 },
  ],
  minChargeMinor: 35_000,
  currency: 'AED',
  surcharges: [
    { code: 'FSC', name: 'Fuel surcharge', basis: 'per_kg', amountMinor: 185, currency: 'AED' },
    { code: 'SSC', name: 'Security surcharge', basis: 'per_kg', amountMinor: 45, currency: 'AED' },
  ],
  validFrom: '2026-10-01',
  validTo: '2026-10-31',
};
const qatar: RateRow = {
  ...lufthansa,
  id: 'r-qr',
  viaCode: 'QADOH',
  viaName: 'Doha',
  carrierName: 'Qatar Airways Cargo',
  service: 'transshipment',
  transitDays: 2,
  breaks: [
    { minQty: 0, priceMinor: 1390 },
    { minQty: 45, priceMinor: 1080 },
    { minQty: 100, priceMinor: 890 },
    { minQty: 300, priceMinor: 760 },
    { minQty: 500, priceMinor: 735 },
    { minQty: 1000, priceMinor: 695 },
  ],
  minChargeMinor: 30_000,
};
const originHandling: LocalCharge = {
  locationCode: 'AEDXB',
  mode: 'air',
  direction: 'export',
  code: 'DOC',
  name: 'Origin handling and documents',
  basis: 'per_shipment',
  amountMinor: 35_000,
  currency: 'AED',
  vatCategory: 'zero',
  active: true,
};
const AL_MAJID = 'org-al-majid';
const marginRules: MarginRule[] = [
  {
    scope: 'default',
    mode: null,
    customerId: null,
    originCode: null,
    destinationCode: null,
    markupType: 'percent',
    markupValue: 14,
    minMarginMinor: null,
    floorPercent: null,
    priority: 0,
  },
  {
    scope: 'customer',
    mode: null,
    customerId: AL_MAJID,
    originCode: null,
    destinationCode: null,
    markupType: 'percent',
    markupValue: 14,
    minMarginMinor: null,
    floorPercent: 10,
    priority: 0,
  },
];
const fx = { base: 'AED', rates: { USD: 3.6725, EUR: 4.0 } };
const q1194: PricingInput = {
  mode: 'air',
  direction: 'export',
  originCode: 'AEDXB',
  destinationCode: 'DEFRA',
  incoterm: null,
  customerId: AL_MAJID,
  chargeableQty: 480,
  containers: 0,
  volumeCbm: 2.88,
  currency: 'AED',
  fx,
  localCharges: [
    originHandling,
    { ...originHandling, direction: 'import', code: 'THC', name: 'Terminal handling (import)' },
  ],
};

describe('chargeable quantities (03 §5.1–5.3)', () => {
  it.each([
    // [label, gross, pieces, divisor, chargeable]
    ['Q-1194: volumetric 480 beats 420 actual', 420, [{ l: 120, w: 80, h: 100, qty: 3 }], 6000, 480],
    ['actual wins', 600, [{ l: 120, w: 80, h: 100, qty: 3 }], 6000, 600],
    ['rounds up to the next 0.5 kg', 10, [{ l: 50, w: 40, h: 31, qty: 1 }], 6000, 10.5],
    ['an exact half stays', 10.5, [], 6000, 10.5],
    [
      'two cargo lines add their volumetric weights',
      100,
      [
        { l: 120, w: 80, h: 100, qty: 1 },
        { l: 60, w: 40, h: 50, qty: 2 },
      ],
      6000,
      200,
    ],
    ['metres convert to cm', 420, [{ l: 1.2, w: 0.8, h: 1.0, qty: 3, unit: 'm' as const }], 6000, 480],
    ['express divisor 5000', 100, [{ l: 120, w: 80, h: 100, qty: 1 }], 5000, 192],
  ])('%s', (_label, grossKg, pieces, divisor, expected) => {
    expect(airChargeable({ grossKg, pieces, divisor }).chargeableKg).toBe(expected);
  });

  it('writes the check line the approval shows', () => {
    const r = airChargeable({ grossKg: 420, pieces: [{ l: 120, w: 80, h: 100, qty: 3 }], divisor: 6000 });
    expect(r.formula).toBe('3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable');
    expect(r.volumeCbm).toBeCloseTo(2.88);
    const heavy = airChargeable({
      grossKg: 612.3,
      pieces: [{ l: 120, w: 80, h: 100, qty: 3 }],
      divisor: 6000,
    });
    expect(heavy.chargeableKg).toBe(612.5);
    expect(heavy.formula).toBe(
      '3 × 120×80×100 cm ÷ 6,000 = 480 kg; actual 612.3 kg is higher: 612.5 kg chargeable',
    );
  });

  it('inches round to the nearest cm before computing', () => {
    expect(pieceCm({ l: 48, w: 40, h: 40, qty: 1, unit: 'in' })).toEqual({ l: 122, w: 102, h: 102, qty: 1 });
  });

  it('never turns floating-point dust into the next step', () => {
    expect(roundUpTo(480.0000000001, 0.5)).toBe(480);
    expect(roundUpTo(480.01, 0.5)).toBe(480.5);
  });

  it.each([
    ['volume wins', 2000, 5.2, 5.2],
    ['weight wins', 6400, 3.1, 6.4],
    ['the 1 W/M minimum', 300, 0.4, 1],
    ['two decimals, rounded up', 1234, 1.231, 1.24],
  ])('LCL W/M: %s', (_l, grossKg, volumeCbm, expected) => {
    expect(lclChargeable({ grossKg, volumeCbm }).revenueTons).toBe(expected);
  });

  it('road part loads use the sheet divisor in whole kg', () => {
    expect(
      roadChargeable({ grossKg: 200, pieces: [{ l: 120, w: 100, h: 100, qty: 1 }], divisor: 3000 })
        .chargeableKg,
    ).toBe(400);
  });

  it('warns when a container is over its typical payload', () => {
    expect(payloadWarning(27_000, [{ type: '20GP', count: 1 }])).toBe(
      '27,000 kg is over 26,500 kg for 1 × 20GP: check the weight',
    );
    expect(payloadWarning(40_000, [{ type: '40HC', count: 2 }])).toBeNull();
  });
});

describe('rates (03 §5.5–5.6)', () => {
  it.each([
    ['Q-1194 direct: +300 band, the +500 break is dearer', lufthansa, 480, 441_600, false],
    ['Q-1194 via Doha', qatar, 480, 364_800, false],
    ['break-point rule: 490 kg is cheaper at 500 × 8.90', lufthansa, 490, 445_000, true],
    ['minimum charge', lufthansa, 10, 35_000, false],
    ['normal rate under 45 kg', lufthansa, 30, 47_400, false],
    ['top band', lufthansa, 1200, 1_008_000, false],
  ])('%s', (_label, rate, qty, amount, pivot) => {
    const c = freightCharge(rate, qty);
    expect(c.amountMinor).toBe(amount);
    expect(c.pivot).toBe(pivot);
  });

  it('a band priced at 0 ("not offered") is never charged, nor pivoted onto', () => {
    // Carriers write 0 for a break they do not sell: 480 kg must stay on +300, not fall to the minimum.
    const withZero: RateRow = {
      ...lufthansa,
      breaks: [...lufthansa.breaks.filter((b) => b.minQty < 500), { minQty: 500, priceMinor: 0 }],
    };
    const c = freightCharge(withZero, 480);
    expect(c.amountMinor).toBe(441_600);
    expect(c.pivot).toBe(false);
    expect(c.minimumApplied).toBe(false);
    expect(() => freightCharge({ ...lufthansa, breaks: [{ minQty: 0, priceMinor: 0 }] }, 10)).toThrow(
      PricingError,
    );
  });

  it('without a normal band, a weight under the first break is charged at that break', () => {
    // +45 at 9.20, +100 at 8.50, minimum 250: 40 kg is 45 kg × 9.20 (414), never 40 × 9.20 (368).
    const noNormal: RateRow = {
      ...lufthansa,
      breaks: [
        { minQty: 45, priceMinor: 920 },
        { minQty: 100, priceMinor: 850 },
      ],
      minChargeMinor: 25_000,
    };
    expect(freightCharge(noNormal, 40)).toMatchObject({ amountMinor: 41_400, chargedQty: 45 });
  });

  it('describes the charge line', () => {
    expect(freightCharge(lufthansa, 480).basis).toBe('480 kg × AED 9.20');
    expect(freightCharge(lufthansa, 490).basis).toBe('500 kg × AED 8.90 (charged at +500 kg break)');
    expect(freightCharge(lufthansa, 10).basis).toBe('minimum charge');
  });

  it('surcharges by basis', () => {
    const rate: RateRow = {
      ...lufthansa,
      surcharges: [
        { code: 'FSC', name: 'Fuel surcharge', basis: 'per_kg', amountMinor: 185, currency: 'AED' },
        { code: 'BAF', name: 'Bunker', basis: 'per_container', amountMinor: 15_000, currency: 'USD' },
        { code: 'AWB', name: 'AWB fee', basis: 'per_shipment', amountMinor: 7_500, currency: 'AED' },
        {
          code: 'PSS',
          name: 'Peak season',
          basis: 'percent_of_freight',
          amountMinor: 0,
          percent: 10,
          currency: 'AED',
        },
      ],
    };
    expect(
      surchargeCharges(rate, { chargeableQty: 480, containers: 2, freightMinor: 441_600 }).map((s) => [
        s.amountMinor,
        s.basis,
      ]),
    ).toEqual([
      [88_800, 'AED 1.85/kg'],
      [30_000, '2 × USD 150.00'],
      [7_500, 'per shipment'],
      [44_160, '10% of freight'],
    ]);
  });

  it('finds the lane, valid on the ready date; groups only without an exact rate', () => {
    const dwc = { ...lufthansa, id: 'r-dwc', originCode: 'AEDWC' };
    const expired = { ...lufthansa, id: 'r-old', validTo: '2026-09-30' };
    const groups = { AEDXB: ['AEDWC'] };
    expect(
      laneRates(
        [lufthansa, dwc, expired],
        { mode: 'air', originCode: 'AEDXB', destinationCode: 'DEFRA', readyDate: '2026-10-29' },
        groups,
      ),
    ).toEqual({
      valid: [lufthansa],
      expired: [expired],
    });
    expect(
      laneRates(
        [dwc],
        { mode: 'air', originCode: 'AEDXB', destinationCode: 'DEFRA', readyDate: '2026-10-29' },
        groups,
      ).valid,
    ).toEqual([dwc]);
    // The ready date after the sheet ends: no valid rate, the expired one says why.
    const late = laneRates([lufthansa], {
      mode: 'air',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      readyDate: '2026-11-02',
    });
    expect(late.valid).toEqual([]);
    expect(late.expired.map((r) => r.validTo)).toEqual(['2026-10-31']);
    // Validity is inclusive at both ends.
    expect(
      laneRates([lufthansa], {
        mode: 'air',
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        readyDate: '2026-10-31',
      }).valid,
    ).toHaveLength(1);
  });
});

describe('quote options (03 §5.7, D1, D2)', () => {
  it('Q-1194 reproduces the mockup exactly', () => {
    const options = buildOptions({
      ...q1194,
      rates: [lufthansa, qatar],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'fastest_first',
      usualPick: 'cheapest',
    });
    expect(
      options.map((o) => [o.label, o.costMinor, o.totalMinor, o.marginMinor, o.markupPercent, o.recommended]),
    ).toEqual([
      ['Option A · direct, 1 day', 587_000, 669_200, 82_200, 14, false],
      ['Option B · via Doha, 2 days', 510_200, 581_600, 71_400, 14, true],
    ]);
    expect(options[0]!.lines.map((l) => [l.label, l.basis, l.costMinor, l.sellMinor])).toEqual([
      ['Air freight', '480 kg × AED 9.20', 441_600, 503_444],
      ['Fuel surcharge', 'AED 1.85/kg', 88_800, 101_232],
      ['Security surcharge', 'AED 0.45/kg', 21_600, 24_624],
      ['Origin handling and documents', 'per shipment', 35_000, 39_900],
    ]);
    // Option B: 5,816.28 → 5,816, the −0.28 absorbed by the freight line.
    expect(options[1]!.lines[0]!.sellMinor).toBe(415_844);
    for (const o of options) expect(o.lines.reduce((s, l) => s + l.sellMinor, 0)).toBe(o.totalMinor);
  });

  it.each([
    [
      'half up at .50',
      [{ code: 'FRT', label: 'f', basis: '', costMinor: 10_000, vatCategory: 'zero' as const }],
      0.5,
      1,
      10_100,
    ],
    [
      'under half rounds down',
      [{ code: 'FRT', label: 'f', basis: '', costMinor: 10_000, vatCategory: 'zero' as const }],
      0.49,
      1,
      10_000,
    ],
    [
      'nearest 10',
      [{ code: 'FRT', label: 'f', basis: '', costMinor: 100_000, vatCategory: 'zero' as const }],
      14,
      10,
      114_000,
    ],
    [
      'nearest 50, half up',
      [{ code: 'FRT', label: 'f', basis: '', costMinor: 102_600, vatCategory: 'zero' as const }],
      0,
      50,
      105_000,
    ],
  ])('option total rounding: %s', (_label, lines, pct, roundTo, total) => {
    expect(
      applyMargin(lines, { markupType: 'percent', markupValue: pct, minMarginMinor: null }, roundTo)
        .totalMinor,
    ).toBe(total);
  });

  it('fixed markup and a minimum margin go on the freight line', () => {
    const lines = [
      { code: 'FRT', label: 'f', basis: '', costMinor: 100_000, vatCategory: 'zero' as const },
      { code: 'DOC', label: 'd', basis: '', costMinor: 20_000, vatCategory: 'zero' as const },
    ];
    const fixed = applyMargin(lines, { markupType: 'fixed', markupValue: 25_000, minMarginMinor: null }, 1);
    expect(fixed.lines.map((l) => l.sellMinor)).toEqual([125_000, 20_000]);
    const floor = applyMargin(lines, { markupType: 'percent', markupValue: 5, minMarginMinor: 30_000 }, 1);
    expect(floor.marginMinor).toBe(30_000);
    expect(floor.totalMinor).toBe(150_000);
  });

  it('picks the margin rule: lane > customer > mode > default, then priority', () => {
    const lane: MarginRule = {
      ...marginRules[0]!,
      scope: 'lane',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      markupValue: 9,
    };
    const mode: MarginRule = { ...marginRules[0]!, scope: 'mode', mode: 'air', markupValue: 12 };
    const q = { mode: 'air' as const, customerId: AL_MAJID, originCode: 'AEDXB', destinationCode: 'DEFRA' };
    expect(marginRuleFor([...marginRules, mode, lane], q)?.markupValue).toBe(9);
    expect(marginRuleFor([...marginRules, mode], q)?.scope).toBe('customer');
    expect(marginRuleFor([marginRules[0]!, mode], q)?.markupValue).toBe(12);
    expect(marginRuleFor([marginRules[0]!, mode], { ...q, mode: 'road' })?.scope).toBe('default');
    expect(marginRuleFor([], q)).toBeNull();
    expect(marginFloor(marginRules, AL_MAJID, 8)).toBe(10);
    expect(marginFloor(marginRules, 'someone-else', 8)).toBe(8);
  });

  it("at equal priority, the customer's own lane rule wins over the lane's rule for everyone", () => {
    const lane: MarginRule = {
      ...marginRules[0]!,
      scope: 'lane',
      customerId: null,
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      markupValue: 14,
      priority: 0,
    };
    const theirs: MarginRule = { ...lane, customerId: AL_MAJID, markupValue: 8 };
    const q = { mode: 'air' as const, customerId: AL_MAJID, originCode: 'AEDXB', destinationCode: 'DEFRA' };
    expect(marginRuleFor([lane, theirs], q)?.markupValue).toBe(8);
    expect(marginRuleFor([theirs, lane], q)?.markupValue).toBe(8);
    // A rule for one mode is more specific than one for every mode.
    const anyMode: MarginRule = {
      ...marginRules[0]!,
      scope: 'customer',
      customerId: AL_MAJID,
      mode: null,
      markupValue: 20,
      priority: 0,
    };
    const airOnly: MarginRule = { ...anyMode, mode: 'air', markupValue: 11 };
    expect(marginRuleFor([anyMode, airOnly], q)?.markupValue).toBe(11);
  });

  it('local charges follow the direction and the incoterm', () => {
    expect(chargeSides('export', null)).toEqual({ origin: true, destination: false });
    expect(chargeSides('export', 'DAP')).toEqual({ origin: true, destination: true });
    expect(chargeSides('import', 'FOB')).toEqual({ origin: false, destination: true });
    expect(chargeSides('import', 'EXW')).toEqual({ origin: true, destination: true });
    // Q-1194: only the AEDXB air-export charge, never the import THC (09 §1.5).
    expect(costLines(lufthansa, q1194).lines.map((l) => l.code)).toEqual(['FRT', 'FSC', 'SSC', 'DOC']);
  });

  it('local charges: per container by size and a minimum charge', () => {
    const thc: LocalCharge = {
      locationCode: 'AEJEA',
      mode: 'sea_fcl',
      direction: 'import',
      code: 'THC',
      name: 'Terminal handling',
      basis: 'per_container',
      amountMinor: 65_000,
      amountByContainer: { '20': 65_000, '40': 95_000 },
      currency: 'AED',
      vatCategory: 'standard',
      active: true,
    };
    const doc: LocalCharge = {
      ...thc,
      code: 'DO',
      name: 'Delivery order',
      basis: 'per_kg',
      amountMinor: 1,
      minChargeMinor: 25_000,
      amountByContainer: null,
    };
    const sea: RateRow = {
      ...lufthansa,
      mode: 'sea_fcl',
      unit: 'per_40',
      originCode: 'CNSHA',
      destinationCode: 'AEJEA',
      breaks: [{ minQty: 0, priceMinor: 120_000 }],
      surcharges: [],
      minChargeMinor: null,
    };
    const lines = costLines(sea, {
      ...q1194,
      mode: 'sea_fcl',
      direction: 'import',
      originCode: 'CNSHA',
      destinationCode: 'AEJEA',
      chargeableQty: 3,
      // 18 t at 0.01 is AED 180, under the AED 250 minimum.
      chargeableKg: 18_000,
      containers: 3,
      containerSizes: [
        { size: '20', count: 1 },
        { size: '40', count: 2 },
      ],
      localCharges: [thc, doc],
    }).lines;
    expect(lines.map((l) => [l.code, l.basis, l.costMinor])).toEqual([
      ['FRT', '3 × 40′ × AED 1,200.00', 360_000],
      ['THC', '1 × 20′ + 2 × 40′', 255_000],
      ['DO', 'minimum charge', 25_000],
    ]);
  });

  it('converts partner currencies with the FX table and refuses an unknown one', () => {
    expect(convertMinor(284_000, 'USD', 'AED', fx)).toBe(1_042_990);
    expect(convertMinor(100_000, 'AED', 'USD', fx)).toBe(27_229);
    expect(convertMinor(100, 'GBP', 'AED', fx)).toBeNull();
    expect(() => costLines({ ...lufthansa, currency: 'GBP' }, q1194)).toThrow('No exchange rate for GBP');
  });

  it('orders options, caps them and recommends the usual pick', () => {
    const third: RateRow = {
      ...qatar,
      id: 'r-ek',
      carrierName: 'Emirates SkyCargo',
      viaCode: null,
      service: 'direct',
      transitDays: 1,
      breaks: [{ minQty: 0, priceMinor: 1000 }],
    };
    const base = {
      ...q1194,
      rates: [lufthansa, qatar, third],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      usualPick: 'cheapest' as const,
    };
    const cheapFirst = buildOptions({ ...base, maxOptions: 2, order: 'cheapest_first' });
    expect(cheapFirst.map((o) => o.carrier)).toEqual(['Qatar Airways Cargo', 'Lufthansa Cargo']);
    expect(cheapFirst.map((o) => o.id)).toEqual(['A', 'B']);
    expect(
      buildOptions({ ...base, maxOptions: 3, order: 'fastest_first', usualPick: 'fastest' }).find(
        (o) => o.recommended,
      )?.transitDays,
    ).toBe(1);
    expect(
      buildOptions({ ...base, maxOptions: 3, order: 'fastest_first', usualPick: 'direct' }).find(
        (o) => o.recommended,
      )?.routing,
    ).toBe('direct');
  });

  it('markup is margin over cost (D2)', () => {
    expect(markupPercent(71_400, 510_200)).toBe(14);
    expect(markupPercent(0, 0)).toBe(0);
  });

  it('validity is the earlier of the quote days and the rates', () => {
    expect(quoteValidUntil('2026-10-27', 7, [{ rateValidTo: '2026-10-31' }])).toBe('2026-10-31');
    expect(quoteValidUntil('2026-10-20', 7, [{ rateValidTo: '2026-10-31' }])).toBe('2026-10-27');
  });

  it('the four Q-1194 checks pass; problems show as warnings or failures', () => {
    const options = buildOptions({
      ...q1194,
      rates: [lufthansa, qatar],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'fastest_first',
      usualPick: 'cheapest',
    });
    const base = {
      readyDate: '2026-10-29',
      validUntil: '2026-10-31',
      options,
      isHazardous: false,
      specialHandling: false,
      chargeableFormula: '3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable',
      floorPercent: 10,
      customerName: 'Al Majid Trading',
    };
    expect(quoteChecks(base).map((c) => [c.result, c.message])).toEqual([
      ['pass', 'Rates still valid on the ready date'],
      ['pass', 'Not hazardous; no special handling'],
      ['pass', '3 × 120×80×100 cm ÷ 6,000 = 480 kg chargeable'],
      ['pass', 'Margin above this customer’s 10% floor'],
    ]);
    const bad = quoteChecks({ ...base, readyDate: '2026-11-02', isHazardous: true, floorPercent: 15 });
    expect(bad.map((c) => c.result)).toEqual(['fail', 'fail', 'pass', 'warn']);
    // Special cargo priced from supplier offers is a warning to check, not "not hazardous" (B257).
    const dg = quoteChecks({
      ...base,
      isHazardous: true,
      pricedBySuppliers: 'Dangerous goods (Class 3, UN1263)',
    });
    expect(dg.find((c) => c.field === 'hazardous')).toMatchObject({
      result: 'warn',
      message:
        'Dangerous goods (Class 3, UN1263): priced from supplier offers. Check each accepted the cargo as described',
    });
  });
});

describe('freight edge branches', () => {
  it('LCL from piece sizes; the formula says when the minimum applies', () => {
    const fromPieces = lclChargeable({ grossKg: 800, pieces: [{ l: 120, w: 100, h: 150, qty: 2 }] });
    expect(fromPieces.volumeCbm).toBeCloseTo(3.6);
    expect(fromPieces.revenueTons).toBe(3.6);
    expect(fromPieces.formula).toBe('max(0.8 t, 3.6 cbm) = 3.6 W/M');
    expect(lclChargeable({ grossKg: 300, volumeCbm: 0.4 }).formula).toBe('0.3 t / 0.4 cbm: minimum 1 W/M');
    expect(lclChargeable({ grossKg: 100 }).revenueTons).toBe(1);
  });

  it('air with no sizes; unknown container types have no payload check', () => {
    expect(airChargeable({ grossKg: 37.2, pieces: [], divisor: 6000 }).formula).toBe(
      '37.5 kg actual = 37.5 kg chargeable',
    );
    expect(payloadWarning(90_000, [{ type: '20OT', count: 1 }])).toBeNull();
  });

  it('a rate without prices is a data error', () => {
    expect(() => freightCharge({ ...lufthansa, breaks: [] }, 100)).toThrow('has no price');
  });

  it('describes container and per-shipment rates, and W/M or cbm surcharges', () => {
    const fcl: RateRow = {
      ...lufthansa,
      unit: 'per_40hc',
      breaks: [{ minQty: 0, priceMinor: 150_000 }],
      minChargeMinor: null,
    };
    expect(freightCharge(fcl, 2).basis).toBe('2 × 40′ HC × AED 1,500.00');
    const truck: RateRow = {
      ...lufthansa,
      unit: 'per_shipment',
      breaks: [{ minQty: 0, priceMinor: 480_000 }],
      minChargeMinor: null,
    };
    expect(freightCharge(truck, 1)).toMatchObject({ amountMinor: 480_000, basis: 'per shipment' });
    const lcl: RateRow = {
      ...lufthansa,
      unit: 'per_wm',
      surcharges: [
        { code: 'LSS', name: 'Low sulphur', basis: 'per_wm', amountMinor: 1_500, currency: 'USD' },
        { code: 'CFS', name: 'CFS', basis: 'per_cbm', amountMinor: 1_000, currency: 'USD' },
      ],
    };
    expect(
      surchargeCharges(lcl, { chargeableQty: 2.5, containers: 0, freightMinor: 0 }).map((s) => [
        s.amountMinor,
        s.basis,
      ]),
    ).toEqual([
      [3_750, 'USD 15.00/W/M'],
      [2_500, 'USD 10.00/cbm'],
    ]);
  });

  it('filters lanes by container unit', () => {
    const forty: RateRow = { ...lufthansa, id: 'r-40', mode: 'sea_fcl', unit: 'per_40' };
    const twenty: RateRow = { ...forty, id: 'r-20', unit: 'per_20' };
    expect(
      laneRates([forty, twenty], {
        mode: 'sea_fcl',
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        readyDate: '2026-10-29',
        unit: 'per_20',
      }).valid.map((r) => r.id),
    ).toEqual(['r-20']);
  });

  it('currency conversion between two foreign currencies, and cross trade charges both sides', () => {
    expect(convertMinor(10_000, 'EUR', 'USD', fx)).toBe(Math.round((10_000 * 4) / 3.6725));
    expect(chargeSides('cross_trade', null)).toEqual({ origin: true, destination: true });
  });

  it('a lane rule for another customer does not apply; a mode rule needs its mode', () => {
    const lane: MarginRule = {
      ...marginRules[0]!,
      scope: 'lane',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      customerId: 'other',
      markupValue: 9,
    };
    const q = { mode: 'air' as const, customerId: AL_MAJID, originCode: 'AEDXB', destinationCode: 'DEFRA' };
    expect(marginRuleFor([lane, marginRules[1]!], q)?.scope).toBe('customer');
    const modeRule: MarginRule = { ...marginRules[0]!, scope: 'mode', mode: 'sea_fcl' };
    expect(marginRuleFor([modeRule], q)).toBeNull();
  });

  it('no direct option: a "direct" customer gets the cheapest recommended; options without transit days', () => {
    const noTransit: RateRow = { ...qatar, transitDays: null };
    const options = buildOptions({
      ...q1194,
      rates: [noTransit],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'fastest_first',
      usualPick: 'direct',
    });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ label: 'Option A · via Doha', recommended: true });
  });

  it('without any margin rule, the tenant default markup applies', () => {
    const options = buildOptions({
      ...q1194,
      rates: [qatar],
      marginRules: [],
      defaultMarkupPercent: 20,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'cheapest_first',
      usualPick: 'no_history',
    });
    expect(options[0]!.markupPercent).toBe(20);
  });

  it('local charges per cbm and per document', () => {
    const cfs: LocalCharge = {
      ...originHandling,
      code: 'CFS',
      name: 'CFS handling',
      basis: 'per_cbm',
      amountMinor: 4_500,
    };
    const bl: LocalCharge = {
      ...originHandling,
      code: 'BL',
      name: 'B/L fee',
      basis: 'per_document',
      amountMinor: 25_000,
    };
    const off: LocalCharge = { ...originHandling, code: 'OLD', active: false };
    const lines = costLines(lufthansa, { ...q1194, volumeCbm: 2, localCharges: [cfs, bl, off] }).lines;
    expect(lines.slice(3).map((l) => [l.code, l.basis, l.costMinor])).toEqual([
      ['CFS', '2 × AED 45', 9_000],
      ['BL', '1 × AED 250', 25_000],
    ]);
  });
});

describe('quote checks, the other outcomes', () => {
  it('special handling warns; a payload warning replaces the formula; no customer name', () => {
    const options = buildOptions({
      ...q1194,
      rates: [qatar],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 1,
      order: 'cheapest_first',
      usualPick: 'cheapest',
    });
    const checks = quoteChecks({
      readyDate: '2026-10-29',
      validUntil: '2026-10-31',
      options,
      isHazardous: false,
      specialHandling: true,
      chargeableFormula: 'x',
      floorPercent: 20,
      customerName: null,
      payloadWarning: '27,000 kg is over 26,500 kg for 1 × 20GP: check the weight',
    });
    expect(checks.map((c) => [c.result, c.message])).toEqual([
      ['pass', 'Rates still valid on the ready date'],
      ['warn', 'Not hazardous; special handling requested'],
      ['warn', '27,000 kg is over 26,500 kg for 1 × 20GP: check the weight'],
      ['warn', 'Margin below the 20% floor on option A'],
    ]);
  });
});

describe('a missing exchange rate names the currency that is missing (pilot readiness)', () => {
  it('a USD cost on a KWD quote asks for KWD, not USD', () => {
    expect(() =>
      buildOptions({
        ...q1194,
        rates: [{ ...lufthansa, currency: 'USD' }],
        currency: 'KWD',
        fx: { base: 'AED', rates: { USD: 3.6725 } },
        marginRules,
        defaultMarkupPercent: 14,
        roundSellTo: 1,
        maxOptions: 3,
        order: 'cheapest_first',
        usualPick: 'cheapest',
      }),
    ).toThrow('No exchange rate for KWD: add it in Settings › Invoices');
  });
});

describe('overlapping rates (10-testing #29)', () => {
  it('the newer row for the same carrier and routing wins, even when dearer', () => {
    const newer: RateRow = {
      ...lufthansa,
      id: 'r-new',
      validFrom: '2026-10-15',
      breaks: lufthansa.breaks.map((b) => ({ ...b, priceMinor: b.priceMinor + 50 })),
    };
    const options = buildOptions({
      ...q1194,
      rates: [lufthansa, newer],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'cheapest_first',
      usualPick: 'cheapest',
    });
    expect(options.map((o) => o.rateRefs)).toEqual([['r-new']]);
  });

  it('same start date: the sheet imported later is the correction and wins, even when dearer', () => {
    // A carrier re-issues its 1 Nov sheet with a GRI: the old copy is still active (not Replaced).
    const old: RateRow = { ...lufthansa, id: 'r-old', importedAt: '2026-10-20T08:00:00.000Z' };
    const corrected: RateRow = {
      ...lufthansa,
      id: 'r-fixed',
      importedAt: '2026-10-28T08:00:00.000Z',
      breaks: lufthansa.breaks.map((b) => ({ ...b, priceMinor: b.priceMinor + 100 })),
    };
    const build = (rates: RateRow[]) =>
      buildOptions({
        ...q1194,
        rates,
        marginRules,
        defaultMarkupPercent: 14,
        roundSellTo: 1,
        maxOptions: 3,
        order: 'cheapest_first',
        usualPick: 'cheapest',
      }).map((o) => o.rateRefs);
    expect(build([old, corrected])).toEqual([['r-fixed']]);
    expect(build([corrected, old])).toEqual([['r-fixed']]);
  });
});

describe('M9 review fixes (pricing engine)', () => {
  const road: RateRow = {
    ...lufthansa,
    id: 'r-road',
    mode: 'road',
    originCode: 'AEJEA',
    destinationCode: 'SARUH',
    carrierName: 'Al Sahra Transport',
    breaks: [
      { minQty: 0, priceMinor: 90 },
      { minQty: 1000, priceMinor: 80 },
    ],
    minChargeMinor: 50_000,
    surcharges: [],
  };
  const roadInput: PricingInput = {
    ...q1194,
    mode: 'road',
    originCode: 'AEJEA',
    destinationCode: 'SARUH',
    chargeableQty: 2000,
    chargeableKg: 2000,
    localCharges: [],
  };

  it('a road rate per kg is charged on the chargeable kg; a truck rate once', () => {
    expect(costLines(road, roadInput).lines[0]!.costMinor).toBe(160_000);
    const truck: RateRow = {
      ...road,
      unit: 'per_shipment',
      breaks: [{ minQty: 0, priceMinor: 420_000 }],
      minChargeMinor: null,
    };
    expect(costLines(truck, roadInput).lines[0]!.costMinor).toBe(420_000);
    // A fuel surcharge per kg on a truck rate still uses the kilograms.
    const fuel: RateRow = {
      ...truck,
      surcharges: [{ code: 'FSC', name: 'Fuel', basis: 'per_kg', amountMinor: 5, currency: 'AED' }],
    };
    expect(costLines(fuel, roadInput).lines[1]!.costMinor).toBe(10_000);
  });

  it('several truck types: only trucks that can carry the weight are offered (02 §3.6 step 5)', () => {
    const truck = (id: string, service: string, priceMinor: number): RateRow => ({
      ...road,
      id,
      service,
      carrierName: `Carrier ${id}`,
      unit: 'per_shipment',
      breaks: [{ minQty: 0, priceMinor }],
      minChargeMinor: null,
    });
    const input = {
      ...roadInput,
      marginRules: [],
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'cheapest_first' as const,
      usualPick: 'cheapest' as const,
    };
    const fleet = [truck('t3', '3-tonne pickup', 120_000), truck('t40', '40ft flatbed', 450_000)];
    // 18 tonnes of steel: the AED 1,200 pickup is not an option.
    expect(buildOptions({ ...input, chargeableKg: 18_000, rates: fleet }).map((o) => o.rateRefs)).toEqual([
      ['t40'],
    ]);
    // 2 tonnes fit both: both are offered, the pickup first.
    expect(buildOptions({ ...input, chargeableKg: 2_000, rates: fleet }).map((o) => o.rateRefs)).toEqual([
      ['t3'],
      ['t40'],
    ]);
    // A truck whose size cannot be read, or cargo heavier than every truck, goes to a person.
    expect(() =>
      buildOptions({ ...input, rates: [truck('a', 'Type A', 100_000), truck('b', 'Type B', 200_000)] }),
    ).toThrow('This lane has several truck types (Type A, Type B): a person picks the truck');
    expect(() => buildOptions({ ...input, chargeableKg: 40_000, rates: fleet })).toThrow(
      '40,000 kg is more than one truck on this lane carries: a person plans it',
    );
  });

  it('per-size container charges: 40′ and 40′ HC take their own amount', () => {
    const thc: LocalCharge = {
      ...originHandling,
      locationCode: 'AEJEA',
      mode: 'sea_fcl',
      direction: 'import',
      code: 'THC',
      name: 'Terminal handling',
      basis: 'per_container',
      amountMinor: 65_000,
      amountByContainer: { '20': 65_000, '40': 95_000 },
    };
    const fcl: PricingInput = {
      ...q1194,
      mode: 'sea_fcl',
      direction: 'import',
      originCode: 'CNSHA',
      destinationCode: 'AEJEA',
      chargeableQty: 2,
      containers: 2,
      localCharges: [thc],
    };
    expect(
      localChargeLines('sea_fcl', { ...fcl, containerSizes: [{ size: '40hc', count: 2 }] })[0],
    ).toMatchObject({
      costMinor: 190_000,
      basis: '2 × 40hc′',
    });
    expect(
      localChargeLines('sea_fcl', { ...fcl, containerSizes: [{ size: '20', count: 2 }] })[0]!.costMinor,
    ).toBe(130_000);
    expect([
      containerSizeKey('per_20'),
      containerSizeKey('per_40'),
      containerSizeKey('per_40hc'),
      containerSizeKey('per_kg'),
    ]).toEqual(['20', '40', '40hc', null]);
  });

  it('currencies with 3 decimals or none convert through major units', () => {
    const gulf = { base: 'AED', rates: { KWD: 11.95, JPY: 0.025, USD: 3.6725 } };
    expect(convertMinor(1_000_000, 'KWD', 'AED', gulf)).toBe(1_195_000); // KWD 1,000 → AED 11,950
    expect(convertMinor(100_000, 'JPY', 'AED', gulf)).toBe(250_000); // JPY 100,000 → AED 2,500
    expect(convertMinor(1_195_000, 'AED', 'KWD', gulf)).toBe(1_000_000);
  });

  it('a rate in a currency without an exchange rate is left out, not the whole lane', () => {
    const inYen: RateRow = { ...qatar, id: 'r-jpy', currency: 'CHF' };
    const options = buildOptions({
      ...q1194,
      rates: [lufthansa, inYen],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'fastest_first',
      usualPick: 'cheapest',
    });
    expect(options.map((o) => o.carrier)).toEqual(['Lufthansa Cargo']);
    expect(() =>
      buildOptions({
        ...q1194,
        rates: [inYen],
        marginRules,
        defaultMarkupPercent: 14,
        roundSellTo: 1,
        maxOptions: 3,
        order: 'fastest_first',
        usualPick: 'cheapest',
      }),
    ).toThrow(/No exchange rate for CHF/);
  });

  it('rates without a known carrier stay separate options', () => {
    const a: RateRow = { ...lufthansa, id: 'x1', carrierName: null };
    const b: RateRow = {
      ...lufthansa,
      id: 'x2',
      carrierName: null,
      breaks: [{ minQty: 0, priceMinor: 1500 }],
    };
    const options = buildOptions({
      ...q1194,
      rates: [a, b],
      marginRules,
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'cheapest_first',
      usualPick: 'cheapest',
    });
    expect(options).toHaveLength(2);
  });

  it('the floor check uses the exact margin: 9.96% is below 10%', () => {
    const option = {
      ...buildOptions({
        ...q1194,
        rates: [lufthansa],
        marginRules,
        defaultMarkupPercent: 14,
        roundSellTo: 1,
        maxOptions: 1,
        order: 'cheapest_first',
        usualPick: 'cheapest',
      })[0]!,
    };
    const thin = { ...option, costMinor: 100_000, marginMinor: 9_960, markupPercent: 10 };
    const checks = quoteChecks({
      readyDate: '2026-10-29',
      validUntil: '2026-10-31',
      options: [thin],
      isHazardous: false,
      specialHandling: false,
      chargeableFormula: 'x',
      floorPercent: 10,
      customerName: null,
    });
    expect(checks.find((c) => c.field === 'margin')!.result).toBe('warn');
  });
});

describe('can you do better (02 §3.6 edge case 11)', () => {
  const option = {
    id: 'A',
    label: 'Option A · direct',
    routing: 'direct',
    transitDays: 1,
    carrier: 'Lufthansa Cargo',
    currency: 'AED',
    costMinor: 510_200,
    totalMinor: 581_600,
    marginMinor: 71_400,
    markupPercent: 14,
    lines: [
      {
        code: 'AFR',
        label: 'Air freight',
        basis: '480 kg',
        costMinor: 475_200,
        vatCategory: 'zero' as const,
        sellMinor: 541_700,
      },
      {
        code: 'ORH',
        label: 'Origin handling',
        basis: 'per shipment',
        costMinor: 35_000,
        vatCategory: 'standard' as const,
        sellMinor: 39_900,
      },
    ],
    rateRefs: [],
    rateValidTo: '2026-10-31',
    pivot: false,
    recommended: true,
  };

  it('lowers the margin to the floor, costs unchanged, total in whole dirhams', () => {
    // 561,220 to the nearest dirham is 561,200, 9.996%: under the floor, so it rounds up (B151).
    const revised = reviseToFloor(option, 10, 1)!;
    expect(revised.totalMinor).toBe(561_300);
    expect(revised.costMinor).toBe(510_200);
    expect(revised.markupPercent).toBe(10);
    expect(revised.lines.reduce((n, l) => n + l.sellMinor, 0)).toBe(revised.totalMinor);
  });

  it("keeps the rule's minimum margin: never a revision under it, even above the floor percent", () => {
    // Cost 5,102; 10% floor gives 5,613 (margin 511), but the rule asks at least AED 600 of margin.
    const revised = reviseToFloor(option, 10, 1, 60_000)!;
    expect(revised.marginMinor).toBeGreaterThanOrEqual(60_000);
    expect(revised.totalMinor).toBe(570_200);
    // A minimum the current price barely meets leaves nothing to offer.
    expect(reviseToFloor(option, 10, 1, option.marginMinor)).toBeNull();
  });

  it('nothing to offer when the option is already at the floor', () => {
    expect(reviseToFloor(option, 14, 1)).toBeNull();
    expect(reviseToFloor(option, 20, 1)).toBeNull();
  });
});

describe('a customer option order applied by code', () => {
  const a = { id: 'A', totalMinor: 669_200, transitDays: 1 };
  const b = { id: 'B', totalMinor: 581_600, transitDays: 2 };
  const c = { id: 'C', totalMinor: 581_600, transitDays: null };
  it('moves the options and keeps their letters', () => {
    expect(presentOptions([a, b], 'cheapest_first').map((o) => o.id)).toEqual(['B', 'A']);
    expect(presentOptions([b, a], 'fastest_first').map((o) => o.id)).toEqual(['A', 'B']);
    expect(presentOptions([c, b, a], 'fastest_first').map((o) => o.id)).toEqual(['A', 'B', 'C']);
  });
});

describe('margin rules in a customer’s quote currency', () => {
  const fx = { base: 'AED', rates: { USD: 3.6725 } };
  const rule = (markupType: 'percent' | 'fixed', markupValue: number, minMarginMinor: number | null) => ({
    scope: 'customer' as const,
    mode: null,
    customerId: 'c',
    originCode: null,
    destinationCode: null,
    markupType,
    markupValue,
    minMarginMinor,
    floorPercent: 10,
    priority: 0,
  });
  it('moves fixed amounts to the quote currency and keeps percentages', () => {
    const [fixed, percent] = marginRulesIn(
      [rule('fixed', 36_725, 18_363), rule('percent', 14, null)],
      'AED',
      'USD',
      fx,
    );
    expect(fixed).toMatchObject({ markupValue: 10_000, minMarginMinor: 5000 });
    expect(percent).toMatchObject({ markupValue: 14, minMarginMinor: null });
    expect(marginRulesIn([fixed!], 'USD', 'USD', fx)[0]).toBe(fixed);
  });
});

describe('pilot review fixes (B150–B152)', () => {
  const sea20: RateRow = {
    ...lufthansa,
    id: 'r-20',
    mode: 'sea_fcl',
    originCode: 'AEJEA',
    destinationCode: 'INNSA',
    carrierName: 'MSC',
    transitDays: 6,
    unit: 'per_20',
    breaks: [{ minQty: 0, priceMinor: 80_000 }],
    minChargeMinor: null,
    currency: 'USD',
    surcharges: [
      { code: 'BAF', name: 'BAF', basis: 'per_container', amountMinor: 15_000, currency: 'USD' },
      { code: 'BL', name: 'B/L fee', basis: 'per_shipment', amountMinor: 5_000, currency: 'USD' },
    ],
  };
  const sea40hc: RateRow = {
    ...sea20,
    id: 'r-40hc',
    unit: 'per_40hc',
    transitDays: 7,
    validTo: '2026-10-30',
    breaks: [{ minQty: 0, priceMinor: 140_000 }],
    surcharges: [
      { code: 'BAF', name: 'BAF', basis: 'per_container', amountMinor: 30_000, currency: 'USD' },
      { code: 'BL', name: 'B/L fee', basis: 'per_shipment', amountMinor: 5_000, currency: 'USD' },
    ],
  };
  const fclInput: PricingInput = {
    ...q1194,
    mode: 'sea_fcl',
    originCode: 'AEJEA',
    destinationCode: 'INNSA',
    customerId: null,
    chargeableQty: 3,
    chargeableKg: 20_000,
    containers: 3,
    containerSizes: [
      { size: '20', count: 2 },
      { size: '40hc', count: 1 },
    ],
    volumeCbm: 0,
    localCharges: [],
  };
  const optionsFor = (input: Partial<Parameters<typeof buildOptions>[0]>) =>
    buildOptions({
      ...fclInput,
      rates: [],
      marginRules: [],
      defaultMarkupPercent: 0,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'cheapest_first',
      usualPick: 'cheapest',
      ...input,
    });
  const usd = (minor: number) => convertMinor(minor, 'USD', 'AED', fx)!;

  it('mixed container sizes: each size at its own rate, per-shipment surcharges once', () => {
    const [option] = optionsFor({
      legs: [
        { unit: 'per_20', count: 2, rates: [sea20] },
        { unit: 'per_40hc', count: 1, rates: [sea40hc] },
      ],
    });
    expect(option!.lines.map((l) => [l.label, l.basis, l.costMinor])).toEqual([
      ['Sea freight', '2 × 20′ × USD 800.00', usd(160_000)],
      ['BAF', '2 × USD 150.00', usd(30_000)],
      ['B/L fee', 'per shipment', usd(5_000)],
      ['Sea freight', '1 × 40′ HC × USD 1,400.00', usd(140_000)],
      ['BAF', '1 × USD 300.00', usd(30_000)],
    ]);
    // The bundle is as good as its weakest rate: the earliest end, the longest transit, both rows referenced.
    expect(option).toMatchObject({ rateValidTo: '2026-10-30', transitDays: 7, rateRefs: ['r-20', 'r-40hc'] });
  });

  it('mixed sizes: the lane for each size, a size without a rate named', () => {
    const q = {
      mode: 'sea_fcl' as const,
      originCode: 'AEJEA',
      destinationCode: 'INNSA',
      readyDate: '2026-10-29',
    };
    const both = containerLegs([sea20, sea40hc], q, [
      { unit: 'per_20', count: 1 },
      { unit: 'per_40hc', count: 1 },
      { unit: 'per_20', count: 1 },
    ]);
    expect(both.legs.map((l) => [l.unit, l.count, l.rates.map((r) => r.id)])).toEqual([
      ['per_20', 2, ['r-20']],
      ['per_40hc', 1, ['r-40hc']],
    ]);
    expect(both.missing).toEqual([]);
    const no40 = containerLegs([sea20], q, [
      { unit: 'per_20', count: 2 },
      { unit: 'per_40hc', count: 1 },
    ]);
    expect(no40.missing).toEqual(['40′ HC']);
  });

  it('mixed sizes: a carrier without a rate for every size is not offered; none at all goes to a person', () => {
    const other: RateRow = { ...sea40hc, id: 'r-cma', carrierName: 'CMA CGM' };
    const options = optionsFor({
      legs: [
        { unit: 'per_20', count: 2, rates: [sea20] },
        { unit: 'per_40hc', count: 1, rates: [sea40hc, other] },
      ],
    });
    expect(options.map((o) => o.carrier)).toEqual(['MSC']);
    expect(() =>
      optionsFor({
        legs: [
          { unit: 'per_20', count: 2, rates: [sea20] },
          { unit: 'per_40hc', count: 1, rates: [other] },
        ],
      }),
    ).toThrow(PricingError);
  });

  it('mixed sizes: the newer row of a carrier wins, then the cheaper; a rate per kg goes to a person', () => {
    const older: RateRow = { ...sea20, id: 'r-20-old', validFrom: '2026-09-01' };
    const dearer: RateRow = { ...sea20, id: 'r-20-dear', breaks: [{ minQty: 0, priceMinor: 90_000 }] };
    const inEur: RateRow = {
      ...sea20,
      id: 'r-20-eur',
      currency: 'EUR',
      breaks: [{ minQty: 0, priceMinor: 1 }],
    };
    const noCarrier: RateRow = { ...sea40hc, id: 'r-40-x', carrierName: null, transitDays: null };
    const [option, ...rest] = optionsFor({
      legs: [
        { unit: 'per_20', count: 2, rates: [older, dearer, sea20, inEur] },
        { unit: 'per_40hc', count: 1, rates: [sea40hc, noCarrier] },
      ],
    });
    expect(option!.rateRefs).toEqual(['r-20', 'r-40hc']);
    // A rate without a carrier is its own carrier, so it pairs with nothing.
    expect(rest).toEqual([]);
    const perKg: RateRow = {
      ...sea40hc,
      surcharges: [{ code: 'W', name: 'W', basis: 'per_kg', amountMinor: 1, currency: 'USD' }],
    };
    expect(() =>
      optionsFor({
        legs: [
          { unit: 'per_20', count: 2, rates: [sea20] },
          { unit: 'per_40hc', count: 1, rates: [perKg] },
        ],
      }),
    ).toThrow('MSC charges per kg across several container sizes');
    expect(() =>
      bundleCostLines(
        [
          { rate: sea20, count: 2 },
          { rate: { ...perKg, carrierName: null }, count: 1 },
        ],
        fclInput,
      ),
    ).toThrow('A rate charges per kg');
  });

  it('mixed sizes: a carrier without a transit time gives none for the option', () => {
    const [option] = optionsFor({
      legs: [
        { unit: 'per_20', count: 2, rates: [{ ...sea20, transitDays: null }] },
        { unit: 'per_40hc', count: 1, rates: [sea40hc] },
      ],
    });
    expect(option!.transitDays).toBeNull();
  });

  it.each<[string, Partial<PricingInput>, RateRow, number]>([
    // LCL 3 W/M, 3,000 kg, USD 0.05/kg → USD 150, not 3 × 0.05.
    [
      'LCL per-kg surcharge on the gross kg',
      { mode: 'sea_lcl', chargeableQty: 3, chargeableKg: 3_000, containers: 0, containerSizes: [] },
      {
        ...sea20,
        mode: 'sea_lcl',
        unit: 'per_wm',
        breaks: [{ minQty: 0, priceMinor: 4_000 }],
        surcharges: [{ code: 'ISPS', name: 'ISPS', basis: 'per_kg', amountMinor: 5, currency: 'USD' }],
      },
      15_000,
    ],
    [
      'FCL per-kg surcharge on the gross kg',
      { chargeableQty: 2, chargeableKg: 20_000, containers: 2, containerSizes: [{ size: '20', count: 2 }] },
      { ...sea20, surcharges: [{ code: 'W', name: 'W', basis: 'per_kg', amountMinor: 1, currency: 'USD' }] },
      20_000,
    ],
  ])('%s', (_name, over, rate, usdMinor) => {
    const { lines } = costLines(rate, { ...fclInput, ...over });
    expect(lines[1]!.costMinor).toBe(usd(usdMinor));
  });

  it('a per-kg charge on a sea quote without a weight goes to a person, never onto the W/M or containers', () => {
    const rate: RateRow = {
      ...sea20,
      surcharges: [{ code: 'W', name: 'W', basis: 'per_kg', amountMinor: 1, currency: 'USD' }],
    };
    expect(() => costLines(rate, { ...fclInput, chargeableKg: null })).toThrow(PricingError);
    const weigh: LocalCharge = {
      ...originHandling,
      locationCode: 'AEJEA',
      mode: 'sea_fcl',
      code: 'WEIGH',
      name: 'Weighing',
      basis: 'per_kg',
      amountMinor: 2,
      vatCategory: 'standard',
    };
    expect(() =>
      localChargeLines('sea_fcl', { ...fclInput, chargeableKg: null, localCharges: [weigh] }),
    ).toThrow(PricingError);
    // 20 t at AED 0.02/kg = AED 400.
    expect(localChargeLines('sea_fcl', { ...fclInput, localCharges: [weigh] })[0]!.costMinor).toBe(40_000);
  });

  it('LCL local charges per cbm bill on the revenue ton (W/M), not the raw volume', () => {
    const cfs: LocalCharge = {
      ...originHandling,
      locationCode: 'AEJEA',
      mode: 'sea_lcl',
      code: 'CFS',
      name: 'CFS handling',
      basis: 'per_cbm',
      amountMinor: 4_000,
    };
    // 3,000 kg in 0.8 cbm: 3 W/M.
    const lines = localChargeLines('sea_lcl', {
      ...fclInput,
      mode: 'sea_lcl',
      chargeableQty: 3,
      chargeableKg: 3_000,
      volumeCbm: 0.8,
      containers: 0,
      localCharges: [cfs],
    });
    expect(lines[0]).toMatchObject({ costMinor: 12_000, basis: '3 × AED 40' });
  });

  const one = (costMinor: number): CostLine[] => [
    { code: 'FRT', label: '', basis: '', costMinor, vatCategory: 'zero' },
  ];
  it.each<[string, Parameters<typeof applyMargin>, number]>([
    // Cost 1,000 with a 20 minimum margin, rounded to 50: 1,020 → 1,050, not back to 1,000.
    [
      'minimum margin survives the rounding',
      [one(100_000), { markupType: 'percent', markupValue: 0, minMarginMinor: 2_000 }, 50],
      105_000,
    ],
    // 2,240 at 10% with a 10% floor: 2,464 → 2,500, not 2,450 (9.4%).
    [
      'the floor survives the rounding',
      [one(224_000), { markupType: 'percent', markupValue: 10, minMarginMinor: null }, 50, 100, 10],
      250_000,
    ],
    [
      'no floor: the nearest',
      [one(224_000), { markupType: 'percent', markupValue: 10, minMarginMinor: null }, 50],
      245_000,
    ],
    // A markup already below the floor is not rounded up to hide it (the margin check warns).
    [
      'a markup below the floor: the nearest',
      [one(224_000), { markupType: 'percent', markupValue: 5, minMarginMinor: null }, 50, 100, 10],
      235_000,
    ],
  ])('%s', (_name, args, total) => {
    expect(applyMargin(...args).totalMinor).toBe(total);
  });

  it.each<[string, number, number]>([
    // KWD 1,234.567 + 10% = 1,358.0237 → KWD 1,358 (1,358,000 fils), not 1,358.02.
    ['KWD', 1_234_567, 1_358_000],
    ['JPY', 123_456, 135_802],
  ])('options round in the currency’s own minor units (%s)', (currency, costMinor, total) => {
    const rate: RateRow = {
      ...sea20,
      currency,
      surcharges: [],
      breaks: [{ minQty: 0, priceMinor: costMinor }],
    };
    const [option] = optionsFor({
      currency,
      fx: { base: currency, rates: {} },
      chargeableQty: 1,
      containers: 1,
      containerSizes: [{ size: '20', count: 1 }],
      rates: [rate],
      defaultMarkupPercent: 10,
    });
    expect(option!.totalMinor).toBe(total);
  });

  it('the floor revision rounds up rather than under the floor', () => {
    const [option] = optionsFor({
      currency: 'USD',
      fx: { base: 'USD', rates: {} },
      chargeableQty: 1,
      containers: 1,
      containerSizes: [{ size: '20', count: 1 }],
      rates: [{ ...sea20, surcharges: [], breaks: [{ minQty: 0, priceMinor: 224_000 }] }],
      defaultMarkupPercent: 20,
      roundSellTo: 50,
    });
    expect(reviseToFloor(option!, 10, 50)?.totalMinor).toBe(250_000);
  });
});

// B231: a door request priced from a port-to-port rate says what the price leaves out, unless the
// forwarder's own local charges on that side cover the door work.
describe('doorScopeNotes', () => {
  const charge = (over: Partial<LocalCharge>): LocalCharge => ({
    locationCode: 'AEJEA',
    mode: 'sea_fcl',
    direction: 'import',
    code: 'DEL',
    name: 'Delivery to consignee',
    basis: 'per_container',
    amountMinor: 80_000,
    currency: 'AED',
    vatCategory: 'standard',
    active: true,
    ...over,
  });
  const exportAir = {
    mode: 'air' as const,
    direction: 'export' as const,
    incoterm: null,
    originCode: 'AEDXB',
    destinationCode: 'DEFRA',
    localCharges: [] as LocalCharge[],
  };
  const DEST_AIR =
    'Customs clearance and delivery at destination are not included: this price ends at the destination airport.';

  it.each([
    ['port_to_port', []],
    ['unknown', []],
    [null, []],
    ['port_to_door', [DEST_AIR]],
    [
      'door_to_door',
      [
        'Pickup and export clearance at origin are not included: this price starts at the origin airport.',
        DEST_AIR,
      ],
    ],
    [
      'door_to_port',
      ['Pickup and export clearance at origin are not included: this price starts at the origin airport.'],
    ],
  ])('an air export asked %s', (scope, notes) => {
    expect(doorScopeNotes({ ...exportAir, serviceScope: scope })).toEqual(notes);
  });

  it('the forwarder’s own pickup and clearance at origin cover that side; by sea it is the port', () => {
    const own = [
      charge({ locationCode: 'AEJEA', direction: 'export', code: 'PU', name: 'Pickup Dubai' }),
      charge({ locationCode: 'AEJEA', direction: 'export', code: 'EXD', name: 'Export declaration' }),
    ];
    expect(
      doorScopeNotes({
        serviceScope: 'door_to_door',
        mode: 'sea_fcl',
        direction: 'export',
        incoterm: null,
        originCode: 'AEJEA',
        destinationCode: 'KEMBA',
        localCharges: own,
      }),
    ).toEqual([
      'Customs clearance and delivery at destination are not included: this price ends at the destination port.',
    ]);
  });

  it('only delivery on file: clearance is still named as left out', () => {
    expect(
      doorScopeNotes({
        serviceScope: 'door_to_door',
        mode: 'sea_fcl',
        direction: 'import',
        incoterm: null,
        originCode: 'CNSHA',
        destinationCode: 'AEJEA',
        localCharges: [charge({})],
      }),
    ).toEqual([
      'Pickup and export clearance at origin are not included: this price starts at the origin port.',
      'Customs clearance at destination is not included.',
    ]);
  });

  it('an import into Dubai with the forwarder’s own clearance and delivery: nothing to say', () => {
    expect(
      doorScopeNotes({
        serviceScope: 'port_to_door',
        mode: 'sea_fcl',
        direction: 'import',
        incoterm: 'FOB',
        originCode: 'CNSHA',
        destinationCode: 'AEJEA',
        localCharges: [charge({}), charge({ code: 'CC', name: 'Customs clearance' })],
      }),
    ).toEqual([]);
  });

  it('charges the price would not add (incoterm, other mode, inactive) do not count', () => {
    const atFra = [
      charge({ locationCode: 'DEFRA', mode: 'air', direction: 'import', name: 'Delivery Frankfurt' }),
      charge({
        locationCode: 'DEFRA',
        mode: 'air',
        direction: 'import',
        code: 'CC',
        name: 'Customs clearance',
      }),
    ];
    // Without DAP/DDP an export adds no destination charge (chargeSides), so the door is not covered.
    expect(doorScopeNotes({ ...exportAir, serviceScope: 'port_to_door', localCharges: atFra })).toEqual([
      DEST_AIR,
    ]);
    expect(
      doorScopeNotes({ ...exportAir, incoterm: 'DAP', serviceScope: 'port_to_door', localCharges: atFra }),
    ).toEqual([]);
    expect(
      doorScopeNotes({
        ...exportAir,
        incoterm: 'DAP',
        serviceScope: 'port_to_door',
        localCharges: atFra.map((c) => ({ ...c, active: false })),
      }),
    ).toEqual([DEST_AIR]);
  });

  it('charges named as forwarders name them count: export documentation, bill of entry, Arabic (review)', () => {
    const own = [
      charge({ locationCode: 'AEJEA', direction: 'export', code: 'PU', name: 'Pickup Dubai' }),
      charge({ locationCode: 'AEJEA', direction: 'export', code: 'BOE', name: 'Bill of entry' }),
    ];
    const sea = {
      serviceScope: 'door_to_port',
      mode: 'sea_fcl' as const,
      direction: 'export' as const,
      incoterm: null,
      originCode: 'AEJEA',
      destinationCode: 'KEMBA',
    };
    expect(doorScopeNotes({ ...sea, localCharges: own })).toEqual([]);
    expect(
      doorScopeNotes({
        ...sea,
        localCharges: [
          charge({ locationCode: 'AEJEA', direction: 'export', code: 'T1', name: 'توصيل ونقل' }),
          charge({ locationCode: 'AEJEA', direction: 'export', code: 'T2', name: 'تخليص جمركي' }),
        ],
      }),
    ).toEqual([]);
    expect(
      doorScopeNotes({
        ...sea,
        localCharges: [
          charge({ locationCode: 'AEJEA', direction: 'export', code: 'DOC', name: 'Export documentation' }),
          ...own.slice(0, 1),
        ],
      }),
    ).toEqual([]);
  });

  it('a remembered price may already include the door: the line says so only "unless stated" (review)', () => {
    expect(doorScopeNotes({ ...exportAir, serviceScope: 'port_to_door', fromMemory: true })).toEqual([
      'Customs clearance and delivery at destination are not included unless stated otherwise.',
    ]);
  });

  it.each([
    [
      'pickup on file, no export clearance',
      [charge({ locationCode: 'AEDXB', mode: 'air', direction: 'export', code: 'PU', name: 'Pickup' })],
      ['Export clearance at origin is not included.'],
    ],
    [
      'export declaration on file, no pickup',
      [
        charge({
          locationCode: 'AEDXB',
          mode: 'air',
          direction: 'export',
          code: 'EXD',
          name: 'Export declaration',
        }),
      ],
      ['Pickup at origin is not included: this price starts at the origin airport.'],
    ],
  ])('one side half covered: %s', (_l, localCharges, notes) => {
    expect(doorScopeNotes({ ...exportAir, serviceScope: 'door_to_port', localCharges })).toEqual(notes);
  });

  it('clearance on file at destination but no delivery', () => {
    expect(
      doorScopeNotes({
        ...exportAir,
        incoterm: 'DDP',
        serviceScope: 'port_to_door',
        localCharges: [
          charge({
            locationCode: 'DEFRA',
            mode: 'air',
            direction: 'import',
            code: 'CC',
            name: 'Customs clearance',
          }),
        ],
      }),
    ).toEqual(['Delivery at destination is not included: this price ends at the destination airport.']);
  });

  it('a remembered price asked door to door names both sides, unless stated', () => {
    expect(doorScopeNotes({ ...exportAir, serviceScope: 'door_to_door', fromMemory: true })).toEqual([
      'Pickup and export clearance at origin are not included unless stated otherwise.',
      'Customs clearance and delivery at destination are not included unless stated otherwise.',
    ]);
    expect(doorScopeNotes({ ...exportAir, serviceScope: 'port_to_port', fromMemory: true })).toEqual([]);
  });

  it('a truck rate is door to door already', () => {
    expect(doorScopeNotes({ ...exportAir, mode: 'road', serviceScope: 'door_to_door' })).toEqual([]);
  });
});
