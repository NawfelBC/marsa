import {
  airChargeable,
  buildOptions,
  laneRates,
  quoteChecks,
  quoteValidUntil,
  type RateRow,
} from '@marsa/core/freight';
import { addDays } from '@marsa/core/time';
import { describe, expect, it } from 'vitest';
import { buildDemoDataset } from './build';
import { DEMO_LOCAL_CHARGES, DEMO_MARGIN_RULES, DEMO_RATE_SHEETS } from './pricing';

// 09 §1.5–1.6: the sheets' sizes, and the Pricing Officer's engine over the seeded rates reproducing the
// seeded Q-1194 draft exactly (D1–D3).

const ANCHOR = '2026-10-27';
const rateRows: RateRow[] = DEMO_RATE_SHEETS.flatMap((sheet) =>
  sheet.rates.map((r, i) => ({
    ...r,
    id: `${sheet.key}:${i}`,
    mode: sheet.mode,
    carrierName:
      r.carrier === 'lufthansa'
        ? 'Lufthansa Cargo'
        : r.carrier === 'qatar'
          ? 'Qatar Airways Cargo'
          : r.carrier,
    viaName: r.routing?.startsWith('via ') ? r.routing.slice(4) : null,
    validFrom: addDays(ANCHOR, sheet.validFromDay),
    validTo: addDays(ANCHOR, sheet.validToDay ?? 3650),
  })),
);

describe('demo prices (09 §1.5–1.6)', () => {
  it('three sheets: 214 air routes, 88 FCL routes expiring at anchor + 6, 36 trucking routes', () => {
    expect(DEMO_RATE_SHEETS.map((s) => [s.name, s.routeCount, s.validToDay])).toEqual([
      ['Air rates, October v3', 214, 4],
      ['MSC FCL, Q4', 88, 6],
      ['Gulf trucking tariff', 36, null],
      // B282: the live demo inbox's gaps (LCL, Khalifa Port, Sharjah and Abu Dhabi trucks).
      ['Blue Harbour LCL, Q4', 12, 76],
      ['Meridian FCL ex Khalifa Port, Q4', 5, 76],
      ['Hatta Ridge trucking tariff', 8, null],
    ]);
    expect(DEMO_RATE_SHEETS.slice(3).map((s) => s.rates.length)).toEqual([12, 15, 24]);
    // None prices a lane of the Al Fajr tender (FCL into Jebel Ali or Khalifa Port).
    expect(DEMO_RATE_SHEETS[4]!.rates.filter((r) => ['AEJEA', 'AEKHL'].includes(r.destinationCode))).toEqual(
      [],
    );
    expect(DEMO_RATE_SHEETS[0]!.rates).toHaveLength(214);
    expect(DEMO_RATE_SHEETS[1]!.rates).toHaveLength(88 * 3);
    expect(DEMO_RATE_SHEETS[2]!.rates).toHaveLength(36);
  });

  it('AEDXB air export has exactly one local charge; about 40 in all', () => {
    expect(
      DEMO_LOCAL_CHARGES.filter(
        (c) => c.locationCode === 'AEDXB' && c.mode === 'air' && c.direction === 'export',
      ),
    ).toEqual([
      expect.objectContaining({
        name: 'Origin handling and documents',
        amountMinor: 35_000,
        vatCategory: 'zero',
      }),
    ]);
    expect(DEMO_LOCAL_CHARGES.length).toBeGreaterThanOrEqual(38);
    expect(DEMO_MARGIN_RULES.filter((r) => r.scope === 'customer')).toHaveLength(7);
  });

  it('the engine over the seeded rates gives the seeded Q-1194 draft exactly', () => {
    const lane = laneRates(rateRows, {
      mode: 'air',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      readyDate: addDays(ANCHOR, 2),
    });
    expect(lane.valid).toHaveLength(2);
    const chargeable = airChargeable({
      grossKg: 420,
      pieces: [{ l: 120, w: 80, h: 100, qty: 3 }],
      divisor: 6000,
    });
    const options = buildOptions({
      mode: 'air',
      direction: 'export',
      originCode: 'AEDXB',
      destinationCode: 'DEFRA',
      incoterm: null,
      customerId: 'al_majid',
      chargeableQty: chargeable.chargeableKg,
      containers: 0,
      volumeCbm: chargeable.volumeCbm,
      currency: 'AED',
      fx: { base: 'AED', rates: { USD: 3.6725 } },
      localCharges: DEMO_LOCAL_CHARGES.map((c) => ({ ...c, active: true })),
      rates: lane.valid,
      marginRules: DEMO_MARGIN_RULES.map((r) => ({
        scope: r.scope,
        mode: r.mode,
        customerId: r.customer,
        originCode: null,
        destinationCode: null,
        markupType: 'percent' as const,
        markupValue: r.markupPercent,
        minMarginMinor: null,
        floorPercent: r.floorPercent,
        priority: r.priority,
      })),
      defaultMarkupPercent: 14,
      roundSellTo: 1,
      maxOptions: 3,
      order: 'fastest_first',
      usualPick: 'cheapest',
    });
    const seeded = buildDemoDataset(43).quotes.find((q) => q.number === 'Q-1194')!;
    expect(
      options.map((o) => ({
        id: o.id,
        label: o.label,
        costMinor: o.costMinor,
        totalMinor: o.totalMinor,
        marginMinor: o.marginMinor,
        lines: o.lines.map((l) => [l.label, l.costMinor, l.sellMinor]),
      })),
    ).toEqual(
      seeded.options.map((o) => ({
        id: o.id,
        label: o.label,
        costMinor: o.costMinor,
        totalMinor: o.totalMinor,
        marginMinor: o.marginMinor,
        lines: (o.lines as Array<{ label: string; costMinor: number; sellMinor: number }>).map((l) => [
          l.label,
          l.costMinor,
          l.sellMinor,
        ]),
      })),
    );
    expect(quoteValidUntil(ANCHOR, 7, options)).toBe('2026-10-31');
    const checks = quoteChecks({
      readyDate: addDays(ANCHOR, 2),
      validUntil: '2026-10-31',
      options,
      isHazardous: false,
      specialHandling: false,
      chargeableFormula: chargeable.formula,
      floorPercent: 10,
      customerName: 'Al Majid Trading',
    });
    expect(checks.map((c) => c.message)).toEqual(seeded.checks!.map((c) => c.message));
  });
});
