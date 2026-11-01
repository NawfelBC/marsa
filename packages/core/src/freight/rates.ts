import type { Mode } from '../enums';
import { formatMoney } from '../format';
import { quantityText } from './chargeable';

// Rate lookup and freight charges (03 §5.5–5.6, 02 §3.6 step 6): the rates for a lane valid on the ready
// date, the weight band with the break-point rule and the minimum charge, and each surcharge by basis.

export type RateUnit = 'per_kg' | 'per_cbm' | 'per_wm' | 'per_20' | 'per_40' | 'per_40hc' | 'per_shipment';

export interface RateBreak {
  /** The band starts here (0 = the normal rate under the first break). */
  minQty: number;
  /** Price per unit, in the rate's minor units. */
  priceMinor: number;
}

export type SurchargeBasis =
  'per_kg' | 'per_cbm' | 'per_wm' | 'per_container' | 'per_shipment' | 'percent_of_freight';

/** As stored in `rates.surcharges` (05-data-model). */
export interface Surcharge {
  code: string;
  name: string;
  basis: SurchargeBasis;
  /** Per kg / cbm / W/M / container / shipment, in minor units (unused for a percentage). */
  amountMinor: number;
  /** For `percent_of_freight`: the percentage, e.g. 12.5. */
  percent?: number;
  currency: string;
}

export interface RateRow {
  id: string;
  mode: Mode;
  originCode: string;
  destinationCode: string;
  viaCode: string | null;
  viaName?: string | null;
  carrierName: string | null;
  service: string;
  transitDays: number | null;
  unit: RateUnit;
  breaks: RateBreak[];
  minChargeMinor: number | null;
  currency: string;
  surcharges: Surcharge[];
  /** Inclusive, YYYY-MM-DD. */
  validFrom: string;
  validTo: string;
  sheetName?: string | null;
  /** When its sheet was imported (ISO): of two rows starting the same day, the later import corrects the other. */
  importedAt?: string;
}

/** A quote the engine cannot price safely: it goes to a person with this message (02 §3.6). */
export class PricingError extends Error {}

/** Location groups: a customer's "Dubai" covers DXB and DWC (02 §3.6 edge case 3). */
export type LocationGroups = Record<string, string[]>;

const inGroup = (code: string, wanted: string, groups: LocationGroups) =>
  code === wanted || (groups[wanted] ?? []).includes(code);

export interface LaneQuery {
  mode: Mode;
  originCode: string;
  destinationCode: string;
  /** YYYY-MM-DD in the tenant's time zone. */
  readyDate: string;
  /** For FCL: the container unit priced (per_20, per_40, per_40hc). */
  unit?: RateUnit;
}

export interface LaneRates {
  valid: RateRow[];
  /** Rates for the lane that are not valid on the ready date ("Rates for this lane expire 31 Oct"). */
  expired: RateRow[];
}

/**
 * The lane's rates: exact codes first, then the location groups (only when no exact rate exists), split
 * into valid on the ready date and not.
 */
export function laneRates(rates: RateRow[], q: LaneQuery, groups: LocationGroups = {}): LaneRates {
  const sameLane = (match: (code: string, wanted: string) => boolean) =>
    rates.filter(
      (r) =>
        r.mode === q.mode &&
        (q.unit === undefined || r.unit === q.unit) &&
        match(r.originCode, q.originCode) &&
        match(r.destinationCode, q.destinationCode),
    );
  const exact = sameLane((c, w) => c === w);
  const lane = exact.length > 0 ? exact : sameLane((c, w) => inGroup(c, w, groups));
  const valid = lane.filter((r) => r.validFrom <= q.readyDate && q.readyDate <= r.validTo);
  return { valid, expired: lane.filter((r) => !valid.includes(r)) };
}

export interface FreightCharge {
  amountMinor: number;
  /** The quantity charged (the next break's minimum when the break-point rule applied). */
  chargedQty: number;
  unitPriceMinor: number;
  /** The break-point rule charged the next band ("charged at +500 kg break"). */
  pivot: boolean;
  minimumApplied: boolean;
  /** "480 kg × AED 9.20". */
  basis: string;
}

/** A rate's unit in words ("kg", "× 40′ HC"). */
export const UNIT_TEXT: Record<RateUnit, string> = {
  per_kg: 'kg',
  per_cbm: 'cbm',
  per_wm: 'W/M',
  per_20: '× 20′',
  per_40: '× 40′',
  per_40hc: '× 40′ HC',
  per_shipment: 'shipment',
};

const rateText = (minor: number, currency: string) => formatMoney(minor, currency, { decimals: 'always' });

/**
 * Base freight for a quantity: the band the quantity falls into, unless charging the next band's minimum at
 * its rate is cheaper (break-point rule); never below the minimum charge (03 §5.5).
 */
export function freightCharge(rate: RateRow, qty: number): FreightCharge {
  // A band at 0 is a break the carrier does not sell (a sheet's "0"), never a price to charge or pivot onto.
  const bands = rate.breaks.filter((b) => b.priceMinor > 0).sort((a, b) => a.minQty - b.minQty);
  if (bands.length === 0)
    throw new PricingError(`${rate.carrierName ?? 'This rate'} has no price on this lane`);
  const covering = [...bands].reverse().find((b) => b.minQty <= qty);
  // No normal band and a weight under the first break: charged as that break's weight at its rate, never
  // the break's rate on fewer kilograms.
  const band = covering ?? bands[0]!;
  let chargedQty = covering ? qty : band.minQty;
  let amount = Math.round(chargedQty * band.priceMinor);
  let price = band.priceMinor;
  let pivot = !covering;
  const next = bands.find((b) => b.minQty > qty);
  if (next) {
    const atNext = Math.round(next.minQty * next.priceMinor);
    if (atNext < amount) {
      amount = atNext;
      chargedQty = next.minQty;
      price = next.priceMinor;
      pivot = true;
    }
  }
  const minimumApplied = rate.minChargeMinor !== null && amount < rate.minChargeMinor;
  if (minimumApplied) amount = rate.minChargeMinor!;
  const unit = UNIT_TEXT[rate.unit];
  const basis = minimumApplied
    ? `minimum charge`
    : rate.unit === 'per_shipment'
      ? 'per shipment'
      : rate.unit.startsWith('per_2') || rate.unit.startsWith('per_4')
        ? `${quantityText(chargedQty)} ${unit} × ${rateText(price, rate.currency)}`
        : `${quantityText(chargedQty)} ${unit} × ${rateText(price, rate.currency)}${pivot ? ` (charged at +${quantityText(chargedQty)} ${unit} break)` : ''}`;
  return { amountMinor: amount, chargedQty, unitPriceMinor: price, pivot, minimumApplied, basis };
}

export interface SurchargeCharge {
  code: string;
  name: string;
  amountMinor: number;
  currency: string;
  /** "AED 1.85/kg", "per shipment", "2 × AED 150", "12% of freight". */
  basis: string;
}

/** Each surcharge on its basis: per chargeable kg, per unit, per container, per shipment or % of freight. */
export function surchargeCharges(
  rate: RateRow,
  input: {
    chargeableQty: number;
    containers: number;
    freightMinor: number;
    /**
     * Kilograms for per-kg surcharges when the rate's own unit is not kg: a truck's chargeable kg, a sea
     * shipment's gross kg. Without it a per-kg surcharge cannot be priced (B150): the W/M or the number of
     * containers is never a weight.
     */
    chargeableKg?: number | null;
  },
): SurchargeCharge[] {
  return rate.surcharges.map((s) => {
    const per = rateText(s.amountMinor, s.currency);
    switch (s.basis) {
      case 'per_kg': {
        const kg = input.chargeableKg ?? (rate.unit === 'per_kg' ? input.chargeableQty : null);
        if (kg === null) throw new PricingError(`${s.name} is charged per kg and the weight is not known`);
        return {
          ...s,
          amountMinor: Math.round(kg * s.amountMinor),
          basis: `${formatMoney(s.amountMinor, s.currency)}/kg`,
        };
      }
      case 'per_cbm':
      case 'per_wm':
        return {
          ...s,
          amountMinor: Math.round(input.chargeableQty * s.amountMinor),
          basis: `${per}/${s.basis === 'per_cbm' ? 'cbm' : 'W/M'}`,
        };
      case 'per_container':
        return {
          ...s,
          amountMinor: input.containers * s.amountMinor,
          basis: `${input.containers} × ${per}`,
        };
      case 'percent_of_freight': {
        const pct = s.percent ?? 0;
        return {
          ...s,
          currency: rate.currency,
          amountMinor: Math.round((input.freightMinor * pct) / 100),
          basis: `${quantityText(pct)}% of freight`,
        };
      }
      default:
        return { ...s, basis: 'per shipment' };
    }
  });
}
