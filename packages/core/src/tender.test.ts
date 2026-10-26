import { describe, expect, it } from 'vitest';
import {
  equipmentKey,
  laneKey,
  laneMarkup,
  lanesFromRows,
  modeFrom,
  resolveLane,
  tenderSummary,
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
