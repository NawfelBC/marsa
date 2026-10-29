import { describe, expect, it } from 'vitest';
import type { RateRow } from './freight/rates';
import {
  bandQty,
  canAskPartners,
  equipmentKey,
  laneKey,
  laneMarkup,
  lanesFromRows,
  mappingFromSuggestion,
  mappingProblems,
  modeFrom,
  modeFromHeaders,
  priceTenderLane,
  resolveLane,
  ruleMarkupFor,
  tenderSummary,
  type LanePriceInput,
  type TenderMapping,
} from './tender';

// The Tender Analyst's rules (02 §3.12): lanes from the confirmed mapping, equipment and duplicates,
// locations, the margin strategy and the summary.

const mapping: TenderMapping = {
  sheet: 'Sea',
  headerRow: 1,
  columns: { origin: 0, destination: 1, equipment: 2, volume: 3, remarks: 5 },
  prices: [{ column: 4, band: null }],
  defaultMode: 'sea_fcl',
};

describe('lanes from the sheet', () => {
  it('reads every data row with both ends, keeping the customer’s row numbers', () => {
    const rows = [
      ['Al Fajr Building Materials tender 2027'],
      ['From', 'To', 'Equipment', 'Annual volume', 'Rate (USD)', 'Remarks'],
      ['Shanghai', 'Jebel Ali', "40' HC", '1,200', null, 'Ceramic tiles'],
      ['', '', '', '', '', ''],
      ['Ningbo', 'Jebel Ali', '20GP', 'n/a', null, null],
      ['Subtotal', '', '', '', '', ''],
    ];
    const lanes = lanesFromRows(rows, [1, 2, 3, 4, 5, 6], mapping);
    expect(lanes.map((l) => [l.row, l.originText, l.destinationText, l.mode, l.volume, l.remarks])).toEqual([
      [3, 'Shanghai', 'Jebel Ali', 'sea_fcl', 1200, 'Ceramic tiles'],
      [5, 'Ningbo', 'Jebel Ali', 'sea_fcl', null, null],
    ]);
  });
});

describe('equipment, mode and duplicates', () => {
  it.each<[string, string | null]>([
    ["40' HC", '40hc'],
    ['40 high cube', '40hc'],
    ['40HQ', '40hc'],
    ['20GP', '20'],
    ["20'", '20'],
    ['40DV', '40'],
    ['flat rack', null],
  ])('%s → %s', (text, key) => {
    expect(equipmentKey(text)).toBe(key);
  });

  it('reads the mode from words, else the tender’s', () => {
    expect(modeFrom('Air freight', null)).toBe('air');
    expect(modeFrom('LCL', 'sea_fcl')).toBe('sea_lcl');
    expect(modeFrom('', 'road')).toBe('road');
  });

  it('the same lane written twice is one key', () => {
    const a = {
      originText: 'Shanghai',
      destinationText: 'Jebel Ali',
      mode: 'sea_fcl' as const,
      equipment: "40' HC",
    };
    const b = {
      originText: 'SHANGHAI ',
      destinationText: 'Jebel-Ali',
      mode: 'sea_fcl' as const,
      equipment: '40HQ',
    };
    expect(laneKey(a)).toBe(laneKey(b));
  });

  it('resolves known places and leaves the rest for the AI', () => {
    const lane = lanesFromRows([[], [], ['Jebel Ali', 'Frankfurt', '', '', '', '']], [1, 2, 3], {
      ...mapping,
      defaultMode: 'air',
    })[0]!;
    expect(resolveLane({ ...lane, originText: 'DXB' })).toEqual({
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
    });
    expect(resolveLane({ ...lane, originText: 'Tiny village 42' }).originCode).toBeNull();
  });
});

describe('margin strategy', () => {
  it('the tender markup, lowered for big lanes, never under the floor', () => {
    const strategy = { markupPercent: 12, volumeDiscount: { minVolume: 500, reducePoints: 3 } };
    expect(laneMarkup(strategy, 14, 8, 100)).toBe(12);
    expect(laneMarkup(strategy, 14, 8, 1_200)).toBe(9);
    expect(
      laneMarkup({ ...strategy, volumeDiscount: { minVolume: 500, reducePoints: 6 } }, 14, 8, 1_200),
    ).toBe(8);
    expect(laneMarkup({ markupPercent: null, volumeDiscount: null }, 14, 8, null)).toBe(14);
  });
});

describe('summary', () => {
  it('counts lanes, priced and gaps, the average markup and the annual value', () => {
    expect(
      tenderSummary([
        { source: 'rate_sheet', sellMinor: 110_000, costMinor: 100_000, currency: 'USD', volume: 10 },
        { source: 'rate_sheet', sellMinor: 230_000, costMinor: 200_000, currency: 'USD', volume: null },
        { source: 'gap', sellMinor: null, costMinor: null, currency: null, volume: 5 },
      ]),
    ).toEqual({
      lanes: 3,
      priced: 2,
      gaps: 1,
      averageMarkupPercent: 12.5,
      annualValue: [{ currency: 'USD', amountMinor: 1_100_000 }],
    });
  });
});

describe('gaps partners can price (02 §3.12 step 5)', () => {
  const gap = {
    source: 'gap',
    gapReason: 'no_rate',
    originCode: 'CNSHA',
    destinationCode: 'AEKHL',
    mode: 'sea_fcl',
    duplicateOfRow: null,
    notes: 'No rate for this lane',
  };
  it.each([
    ['a lane with no rate', {}, true],
    ['an expired rate', { gapReason: 'expired_rate' }, true],
    ['a priced lane', { source: 'rate_sheet', gapReason: null }, false],
    ['a place nobody can read', { gapReason: 'location_unclear', originCode: null }, false],
    ['equipment we do not price', { gapReason: 'unsupported_equipment' }, false],
    ['no origin code', { originCode: null }, false],
    ['an empty destination code', { destinationCode: '' }, false],
    ['no mode', { mode: null }, false],
    ['a repeat of another row', { duplicateOfRow: 7 }, false],
    ['already asked', { notes: 'Asked partners (RR-1041) · No rate for this lane' }, false],
  ])('%s → %s', (_name, over, expected) => {
    expect(canAskPartners({ ...gap, ...over })).toBe(expected);
  });
});

describe('tender corners', () => {
  it('without a mode nothing resolves; unknown equipment is compared as written', () => {
    const lane = lanesFromRows([[], [], ['Shanghai', 'Jebel Ali', 'flat rack', '', '', '']], [1, 2, 3], {
      ...mapping,
      defaultMode: null,
    })[0]!;
    expect(resolveLane(lane)).toEqual({ originCode: null, destinationCode: null });
    expect(laneKey(lane)).toContain('flatrack');
    expect(equipmentKey(null)).toBeNull();
    expect(equipmentKey('45HC')).toBe('45hc');
    expect(equipmentKey('Reefer')).toBe('reefer');
  });

  it('a summary with no priced lanes, and lanes without currency', () => {
    expect(
      tenderSummary([{ source: 'gap', sellMinor: null, costMinor: null, currency: null, volume: null }]),
    ).toEqual({
      lanes: 1,
      priced: 0,
      gaps: 1,
      averageMarkupPercent: null,
      annualValue: [],
    });
    expect(
      tenderSummary([{ source: 'manual', sellMinor: 100, costMinor: 0, currency: null, volume: 2 }])
        .annualValue,
    ).toEqual([{ currency: '', amountMinor: 200 }]);
  });
});

const rate = (over: Partial<RateRow>): RateRow => ({
  id: 'r1',
  mode: 'sea_fcl',
  originCode: 'CNSHA',
  destinationCode: 'AEJEA',
  viaCode: null,
  carrierName: 'MSC',
  service: 'direct',
  transitDays: 18,
  unit: 'per_40hc',
  breaks: [{ minQty: 0, priceMinor: 180_000 }],
  minChargeMinor: null,
  currency: 'USD',
  surcharges: [{ code: 'BAF', name: 'Bunker', basis: 'per_container', amountMinor: 22_000, currency: 'USD' }],
  validFrom: '2026-10-01',
  validTo: '2026-11-02',
  ...over,
});

const lane = (over: Partial<LanePriceInput>): LanePriceInput => ({
  mode: 'sea_fcl',
  originCode: 'CNSHA',
  destinationCode: 'AEJEA',
  equipment: "40'HC",
  bands: [{ column: 7, band: null }],
  rates: [rate({})],
  today: '2026-10-27',
  currency: 'USD',
  fx: { base: 'AED', rates: { USD: 3.6725 } },
  markupPercent: 14,
  roundSellTo: 1,
  ...over,
});

describe('pricing a tender lane (02 §3.12 steps 4–5)', () => {
  it('a container lane: freight and per-container surcharges, the markup, rounded to whole dollars', () => {
    // (1,800 + 220) × 1.14 = 2,302.80 → USD 2,303.
    expect(priceTenderLane(lane({}))).toMatchObject({
      kind: 'priced',
      rateId: 'r1',
      carrier: 'MSC',
      transitDays: 18,
      prices: [{ column: 7, band: null, costMinor: 202_000, sellMinor: 230_300 }],
    });
  });

  it('the cheapest valid rate wins; the same input prices the same way again', () => {
    const rates = [
      rate({}),
      rate({ id: 'r2', carrierName: 'CMA CGM', breaks: [{ minQty: 0, priceMinor: 170_000 }] }),
    ];
    const once = priceTenderLane(lane({ rates }));
    expect(once).toMatchObject({ kind: 'priced', rateId: 'r2' });
    expect(priceTenderLane(lane({ rates }))).toEqual(once);
  });

  it('converts to the tender currency', () => {
    const priced = priceTenderLane(lane({ currency: 'AED' }));
    // 2,020 USD × 3.6725 = 7,418.45 AED cost; sell 2,302.80 USD = 8,457.03 → AED 8,457.
    expect(priced).toMatchObject({ prices: [{ costMinor: 741_845, sellMinor: 845_700 }] });
  });

  it.each([
    ['mode not given', { mode: null }, 'mode_unknown'],
    ['a place code could not find', { originCode: null }, 'location_unclear'],
    ['an open top container', { equipment: "40' Open Top" }, 'unsupported_equipment'],
    ['no rate for the lane', { originCode: 'KRPUS' }, 'no_rate'],
    ['only an expired rate', { today: '2026-11-10' }, 'expired_rate'],
    ['a rate in a currency without an exchange rate', { currency: 'EUR' }, 'no_rate'],
  ] as const)('a gap with its reason: %s', (_name, over, reason) => {
    expect(priceTenderLane(lane(over as Partial<LanePriceInput>))).toMatchObject({ kind: 'gap', reason });
  });

  it('air: one price per weight band, per kg with the per-kg surcharges, in cents', () => {
    const air = rate({
      mode: 'air',
      originCode: 'DEFRA',
      unit: 'per_kg',
      breaks: [
        { minQty: 0, priceMinor: 1_000 },
        { minQty: 45, priceMinor: 820 },
        { minQty: 100, priceMinor: 700 },
      ],
      minChargeMinor: 30_000,
      surcharges: [
        { code: 'FSC', name: 'Fuel', basis: 'per_kg', amountMinor: 150, currency: 'USD' },
        { code: 'AWB', name: 'AWB fee', basis: 'per_shipment', amountMinor: 2_500, currency: 'USD' },
      ],
    });
    const priced = priceTenderLane(
      lane({
        mode: 'air',
        originCode: 'DEFRA',
        equipment: null,
        rates: [air],
        bands: [
          { column: 3, band: 'Min' },
          { column: 4, band: '-45 kg' },
          { column: 5, band: '+45 kg' },
          { column: 6, band: '+100 kg' },
        ],
      }),
    );
    expect(priced).toMatchObject({
      kind: 'priced',
      prices: [
        { band: 'Min', costMinor: 30_000, sellMinor: 34_200 },
        { band: '-45 kg', costMinor: 1_150, sellMinor: 1_311 },
        { band: '+45 kg', costMinor: 970, sellMinor: 1_106 },
        { band: '+100 kg', costMinor: 850, sellMinor: 969 },
      ],
      excluded: ['AWB fee'],
    });
  });

  it('road: the truck the tender asks for, per trip with its border fee', () => {
    const trucks = [
      rate({
        id: 't1',
        mode: 'road',
        originCode: 'AEJEA',
        destinationCode: 'SARUH',
        unit: 'per_shipment',
        service: '40ft flatbed',
        currency: 'AED',
        breaks: [{ minQty: 0, priceMinor: 480_000 }],
        surcharges: [
          { code: 'BORDER', name: 'Border', basis: 'per_shipment', amountMinor: 45_000, currency: 'AED' },
        ],
      }),
      rate({
        id: 't2',
        mode: 'road',
        originCode: 'AEJEA',
        destinationCode: 'SARUH',
        unit: 'per_shipment',
        service: '3-tonne pickup',
        currency: 'AED',
        breaks: [{ minQty: 0, priceMinor: 180_000 }],
        surcharges: [],
      }),
    ];
    expect(
      priceTenderLane(
        lane({
          mode: 'road',
          originCode: 'AEJEA',
          destinationCode: 'SARUH',
          equipment: 'Flatbed 40ft',
          rates: trucks,
          currency: 'AED',
        }),
      ),
    ).toMatchObject({ kind: 'priced', rateId: 't1', prices: [{ costMinor: 525_000, sellMinor: 598_500 }] });
  });

  it('a container sheet with one price column per size fills each from its own rate', () => {
    const rates = [
      rate({ id: 'r20', unit: 'per_20', breaks: [{ minQty: 0, priceMinor: 100_000 }] }),
      rate({}),
    ];
    const priced = priceTenderLane(
      lane({
        equipment: null,
        rates,
        bands: [
          { column: 4, band: "20'" },
          { column: 5, band: '40HC' },
        ],
      }),
    );
    expect(priced).toMatchObject({
      kind: 'priced',
      prices: [
        { column: 4, costMinor: 122_000, sellMinor: 139_100 },
        { column: 5, costMinor: 202_000, sellMinor: 230_300 },
      ],
    });
  });
});

describe('tender pricing corners', () => {
  it('LCL per W/M: its own surcharges and a percentage; one in another currency is left out', () => {
    const lcl = rate({
      mode: 'sea_lcl',
      unit: 'per_wm',
      breaks: [{ minQty: 0, priceMinor: 4_000 }],
      surcharges: [
        { code: 'CFS', name: 'CFS', basis: 'per_wm', amountMinor: 1_000, currency: 'USD' },
        {
          code: 'PSS',
          name: 'Peak season',
          basis: 'percent_of_freight',
          amountMinor: 0,
          percent: 10,
          currency: 'USD',
        },
        { code: 'THC', name: 'Terminal handling', basis: 'per_wm', amountMinor: 3_000, currency: 'AED' },
        { code: 'BL', name: 'B/L fee', basis: 'per_shipment', amountMinor: 5_000, currency: 'USD' },
        { code: 'CNT', name: 'Container fee', basis: 'per_container', amountMinor: 5_000, currency: 'USD' },
      ],
    });
    expect(priceTenderLane(lane({ mode: 'sea_lcl', equipment: null, rates: [lcl] }))).toMatchObject({
      kind: 'priced',
      prices: [{ costMinor: 5_400, sellMinor: 6_156 }],
      excluded: ['Terminal handling', 'B/L fee', 'Container fee'],
    });
  });

  it('a size column with no rate of its own, an air "Min" without a minimum, no price columns', () => {
    expect(
      priceTenderLane(
        lane({
          equipment: null,
          bands: [
            { column: 4, band: "40'HC" },
            { column: 5, band: "20'" },
          ],
        }),
      ),
    ).toMatchObject({ kind: 'gap', reason: 'no_rate' });
    const air = rate({
      mode: 'air',
      unit: 'per_kg',
      breaks: [{ minQty: 0, priceMinor: 900 }],
      surcharges: [],
    });
    expect(
      priceTenderLane(
        lane({ mode: 'air', equipment: null, rates: [air], bands: [{ column: 2, band: 'Min' }] }),
      ),
    ).toMatchObject({ kind: 'gap', reason: 'no_rate' });
    expect(priceTenderLane(lane({ bands: [] }))).toMatchObject({
      kind: 'priced',
      prices: [{ column: -1, sellMinor: 230_300 }],
    });
    // A rate without a price at all prices nothing.
    expect(priceTenderLane(lane({ rates: [rate({ breaks: [] })] }))).toMatchObject({
      kind: 'gap',
      reason: 'no_rate',
    });
  });

  it('road: any truck when the tender names none or one we do not know', () => {
    const truck = rate({ mode: 'road', unit: 'per_shipment', service: '40ft flatbed', surcharges: [] });
    expect(priceTenderLane(lane({ mode: 'road', equipment: null, rates: [truck] }))).toMatchObject({
      kind: 'priced',
    });
    expect(priceTenderLane(lane({ mode: 'road', equipment: 'Box truck', rates: [truck] }))).toMatchObject({
      kind: 'priced',
    });
  });

  it('an air sheet is recognised from its headers alone; equal prices are ordered by rate', () => {
    expect(modeFromHeaders(['Origin', 'Destination', 'Chargeable kg'], [{ column: 2, band: null }])).toBe(
      'air',
    );
    const rates = [rate({ id: 'b' }), rate({ id: 'a' })];
    expect(priceTenderLane(lane({ rates }))).toMatchObject({ rateId: 'a' });
  });
});

describe('the mapping a person confirms', () => {
  it('takes the most confident column per field, the price columns in order, and guesses the mode', () => {
    const m = mappingFromSuggestion(
      {
        sheet: 'Air',
        headerRow: 0,
        columns: [
          { index: 0, field: 'origin', band: null, confidence: 0.9 },
          { index: 1, field: 'destination', band: null, confidence: 0.9 },
          { index: 2, field: 'origin_country', band: null, confidence: 0.8 },
          { index: 5, field: 'price_to_fill', band: '+45 kg', confidence: 0.9 },
          { index: 4, field: 'price_to_fill', band: '-45 kg', confidence: 0.9 },
          { index: 6, field: 'ignore', band: null, confidence: 0.5 },
        ],
      },
      ['Origin Airport', 'Destination Airport', 'Country', 'Min', '-45 kg', '+45 kg', 'Notes'],
    );
    expect(m).toEqual({
      sheet: 'Air',
      headerRow: 0,
      columns: { origin: 0, destination: 1, originCountry: 2 },
      prices: [
        { column: 4, band: '-45 kg' },
        { column: 5, band: '+45 kg' },
      ],
      defaultMode: 'air',
    });
    expect(mappingProblems(m)).toEqual([]);
  });

  it.each([
    [['POL', 'POD', 'Container', 'Rate USD'], [{ column: 3, band: null }], 'sea_fcl'],
    [['From', 'To', 'Truck type', 'Price per trip'], [{ column: 3, band: null }], 'road'],
    [['Origin', 'Destination', 'CBM', 'Rate per W/M'], [{ column: 3, band: null }], 'sea_lcl'],
    [['A', 'B', 'C'], [{ column: 2, band: null }], null],
  ] as const)('the mode from the headers: %j', (headers, prices, mode) => {
    expect(modeFromHeaders([...headers], [...prices])).toBe(mode);
  });

  it('container sizes in the equipment column mean sea FCL, whatever the headers say', () => {
    const m = mappingFromSuggestion(
      {
        sheet: 'S',
        headerRow: 0,
        columns: [
          { index: 0, field: 'origin', band: null, confidence: 1 },
          { index: 1, field: 'destination', band: null, confidence: 1 },
          { index: 2, field: 'equipment', band: null, confidence: 1 },
          { index: 3, field: 'price_to_fill', band: null, confidence: 1 },
        ],
      },
      ['From', 'To', 'Unit', 'Your rate'],
      [
        ['From', 'To', 'Unit', 'Your rate'],
        ['Shanghai', 'JEA', "40'HC", ''],
      ],
    );
    expect(m.defaultMode).toBe('sea_fcl');
    expect(modeFromHeaders(['Origin City', 'Est. annual volume (containers)'], [])).toBe('sea_fcl');
  });

  it('a mode column means no default mode; no origin or destination is a problem', () => {
    const m = mappingFromSuggestion(
      { sheet: 'S', headerRow: 2, columns: [{ index: 3, field: 'mode', band: null, confidence: 1 }] },
      [],
    );
    expect(m.defaultMode).toBeNull();
    expect(mappingProblems(m)).toEqual([
      'Choose the origin column',
      'Choose the destination column',
      'Choose at least one column to write prices into',
    ]);
  });

  it('says what is missing before pricing', () => {
    expect(
      mappingProblems({
        sheet: 'S',
        headerRow: 0,
        columns: { origin: 1, destination: 1 },
        prices: [],
        defaultMode: null,
      }),
    ).toEqual([
      'Choose at least one column to write prices into',
      'Choose the mode of this sheet',
      'A column is used for two fields',
    ]);
  });

  it.each([
    ['+45 kg', 45],
    ['-45', 0],
    ['100-300 kg', 100],
    ['Min', null],
    [null, 0],
  ] as const)('band %s is priced at %s kg', (band, qty) => expect(bandQty(band)).toBe(qty));

  it('the margin rules give the markup, else the default', () => {
    const q = { mode: 'sea_fcl' as const, customerId: 'c1', originCode: 'CNSHA', destinationCode: 'AEJEA' };
    const rule = {
      id: 'm1',
      scope: 'customer' as const,
      customerId: 'c1',
      mode: null,
      originCode: null,
      destinationCode: null,
      markupType: 'percent' as const,
      markupValue: 9,
      minMarginMinor: null,
      floorPercent: 7,
      priority: 0,
    };
    expect(ruleMarkupFor([rule], q, 14)).toBe(9);
    expect(ruleMarkupFor([], q, 14)).toBe(14);
    expect(ruleMarkupFor([{ ...rule, markupType: 'fixed' }], q, 14)).toBe(14);
  });
});
