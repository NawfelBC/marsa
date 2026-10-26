import type { MarginScope, Mode, ShipmentDirection, VatCategory } from '../enums';
import { currencyExponent, formatMoney } from '../format';
import { addDays } from '../time';
import { quantityText } from './chargeable';
import { freightCharge, surchargeCharges, type RateRow } from './rates';

// Building quote options (03 §5.7, 02 §3.6 steps 8–11): cost lines from a rate and the local charges,
// the margin rule, sell lines in fils with only the option total rounded (D1), markup on cost (D2), the
// options in order with the recommended one, the validity and the quote checks.

export interface LocalCharge {
  locationCode: string;
  mode: Mode;
  direction: ShipmentDirection;
  code: string;
  name: string;
  basis: 'per_shipment' | 'per_container' | 'per_kg' | 'per_cbm' | 'per_document';
  amountMinor: number;
  /** Charged at least this much (per the charge, after the quantity). */
  minChargeMinor?: number | null;
  /** Per-container charges by size, e.g. { "20": 65000, "40": 95000 }. */
  amountByContainer?: Record<string, number> | null;
  currency: string;
  vatCategory: VatCategory;
  active: boolean;
}

export interface MarginRule {
  scope: MarginScope;
  mode: Mode | null;
  customerId: string | null;
  originCode: string | null;
  destinationCode: string | null;
  markupType: 'percent' | 'fixed';
  /** Percent, or minor units for `fixed`. */
  markupValue: number;
  minMarginMinor: number | null;
  floorPercent: number | null;
  priority: number;
}

export interface FxTable {
  base: string;
  rates: Record<string, number>;
}

export interface CostLine {
  code: string;
  label: string;
  basis: string;
  costMinor: number;
  vatCategory: VatCategory;
}

export interface OptionLine extends CostLine {
  sellMinor: number;
}

export interface QuoteOption {
  id: string;
  label: string;
  routing: string;
  transitDays: number | null;
  carrier: string | null;
  currency: string;
  costMinor: number;
  totalMinor: number;
  marginMinor: number;
  /** Margin ÷ cost (D2), one decimal. */
  markupPercent: number;
  lines: OptionLine[];
  rateRefs: string[];
  rateValidTo: string;
  /** The break-point rule charged the next band. */
  pivot: boolean;
  recommended: boolean;
}

/** Which sides' local charges a quote carries (03 §7): ours, plus the far side when the terms include it. */
export function chargeSides(
  direction: ShipmentDirection,
  incoterm: string | null,
): { origin: boolean; destination: boolean } {
  const term = incoterm?.toUpperCase() ?? null;
  if (direction === 'export')
    return { origin: true, destination: term !== null && ['DAP', 'DPU', 'DDP'].includes(term) };
  if (direction === 'import')
    return { origin: term !== null && ['EXW', 'FCA'].includes(term), destination: true };
  return { origin: true, destination: true };
}

/** Converts minor units between currencies through the tenant's FX table (base per unit of the other). */
export function convertMinor(amountMinor: number, from: string, to: string, fx: FxTable): number | null {
  if (from === to) return amountMinor;
  const toBase = from === fx.base ? 1 : fx.rates[from];
  const fromBase = to === fx.base ? 1 : fx.rates[to];
  if (toBase === undefined || fromBase === undefined) return null;
  // Through major units: KWD, BHD and OMR have 3 decimals, JPY none.
  const major = amountMinor / 10 ** currencyExponent(from);
  return Math.round(((major * toBase) / fromBase) * 10 ** currencyExponent(to));
}

export interface PricingInput {
  mode: Mode;
  direction: ShipmentDirection;
  originCode: string;
  destinationCode: string;
  incoterm: string | null;
  customerId: string | null;
  /** Chargeable kg (air, road), W/M (LCL), or containers (FCL). */
  chargeableQty: number;
  /** Chargeable kg whatever the mode (per-kg charges on a truck or LCL quote); null when unknown. */
  chargeableKg?: number | null;
  containers: number;
  /** FCL containers by size ("20", "40", "40hc"), for per-container charges that differ by size. */
  containerSizes?: Array<{ size: string; count: number }>;
  volumeCbm: number;
  currency: string;
  fx: FxTable;
  localCharges: LocalCharge[];
}

export class PricingError extends Error {}

/** The cost lines of one rate: freight, its surcharges, then the local charges, all in the quote currency. */
export function costLines(rate: RateRow, input: PricingInput): { lines: CostLine[]; pivot: boolean } {
  const convert = (minor: number, currency: string) => {
    const v = convertMinor(minor, currency, input.currency, input.fx);
    if (v === null) throw new PricingError(`No exchange rate for ${currency}: add it in Settings › Invoices`);
    return v;
  };
  // The quantity follows the rate's unit: a truck priced per truck is one, per kg the chargeable kg.
  const qty = rate.unit === 'per_shipment' ? 1 : input.chargeableQty;
  const freight = freightCharge(rate, qty);
  const lines: CostLine[] = [
    {
      code: 'FRT',
      label: rate.mode === 'air' ? 'Air freight' : rate.mode === 'road' ? 'Road freight' : 'Sea freight',
      basis: freight.basis,
      costMinor: convert(freight.amountMinor, rate.currency),
      // Freight of an export or import is zero-rated in the UAE (international transport).
      vatCategory: 'zero',
    },
  ];
  for (const s of surchargeCharges(rate, {
    chargeableQty: qty,
    containers: input.containers,
    freightMinor: freight.amountMinor,
    chargeableKg: input.chargeableKg ?? null,
  })) {
    lines.push({
      code: s.code,
      label: s.name,
      basis: s.basis,
      costMinor: convert(s.amountMinor, s.currency),
      vatCategory: 'zero',
    });
  }
  lines.push(...localChargeLines(rate.mode, input));
  return { lines, pivot: freight.pivot };
}

/** The local charges a quote carries (02 §3.6 step 8): our side, plus the far side when the terms include it. */
export function localChargeLines(mode: Mode, input: PricingInput): CostLine[] {
  const convert = (minor: number, currency: string) => {
    const v = convertMinor(minor, currency, input.currency, input.fx);
    if (v === null) throw new PricingError(`No exchange rate for ${currency}: add it in Settings › Invoices`);
    return v;
  };
  const lines: CostLine[] = [];
  const sides = chargeSides(input.direction, input.incoterm);
  const qtyFor = (c: LocalCharge) =>
    c.basis === 'per_container'
      ? input.containers
      : c.basis === 'per_kg'
        ? (input.chargeableKg ?? input.chargeableQty)
        : c.basis === 'per_cbm'
          ? input.volumeCbm
          : 1;
  for (const c of input.localCharges) {
    const side =
      c.locationCode === input.originCode && c.direction === 'export'
        ? sides.origin
        : c.locationCode === input.destinationCode && c.direction === 'import'
          ? sides.destination
          : false;
    if (!c.active || c.mode !== mode || !side) continue;
    const qty = qtyFor(c);
    const sizes = c.basis === 'per_container' && c.amountByContainer ? (input.containerSizes ?? []) : [];
    const raw =
      sizes.length > 0
        ? sizes.reduce((sum, k) => sum + sizeAmount(c, k.size) * k.count, 0)
        : Math.round(c.amountMinor * qty);
    const amount = Math.max(raw, c.minChargeMinor ?? 0);
    lines.push({
      code: c.code,
      label: c.name,
      basis:
        amount > raw
          ? 'minimum charge'
          : c.basis === 'per_shipment'
            ? 'per shipment'
            : sizes.length > 0
              ? sizes.map((k) => `${k.count} × ${k.size}′`).join(' + ')
              : `${quantityText(qty)} × ${formatMoney(c.amountMinor, c.currency)}`,
      costMinor: convert(amount, c.currency),
      vatCategory: c.vatCategory,
    });
  }
  return lines;
}

/** The charge for one container size; a 40′ high cube takes the 40′ amount when it has none of its own. */
function sizeAmount(c: LocalCharge, size: string): number {
  const by = c.amountByContainer ?? {};
  return by[size] ?? (size === '40hc' ? by['40'] : undefined) ?? c.amountMinor;
}

/** "20", "40" or "40hc": the size key of a container rate unit. */
export function containerSizeKey(unit: string): string | null {
  return unit === 'per_20' ? '20' : unit === 'per_40' ? '40' : unit === 'per_40hc' ? '40hc' : null;
}

/**
 * The floor that applies to a quote: the floor of the rule that prices it (lane, customer, mode), else
 * the customer's own floor, else the tenant's minimum.
 */
export function floorFor(
  rules: MarginRule[],
  q: { mode: Mode; customerId: string | null; originCode: string; destinationCode: string },
  tenantMinimumPercent: number,
): number {
  return marginRuleFor(rules, q)?.floorPercent ?? marginFloor(rules, q.customerId, tenantMinimumPercent);
}

const SCOPE_RANK: Record<MarginScope, number> = { lane: 0, customer: 1, mode: 2, default: 3 };

/** The margin rule that applies: lane > customer > mode > default, then the highest priority (02 §3.6 step 9). */
export function marginRuleFor(
  rules: MarginRule[],
  q: { mode: Mode; customerId: string | null; originCode: string; destinationCode: string },
): MarginRule | null {
  const matches = rules.filter((r) => {
    if (r.mode !== null && r.mode !== q.mode) return false;
    switch (r.scope) {
      case 'lane':
        return (
          r.originCode === q.originCode &&
          r.destinationCode === q.destinationCode &&
          (r.customerId === null || r.customerId === q.customerId)
        );
      case 'customer':
        return r.customerId !== null && r.customerId === q.customerId;
      case 'mode':
        return r.mode === q.mode;
      default:
        return true;
    }
  });
  return (
    matches.sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || b.priority - a.priority)[0] ?? null
  );
}

/** The margin floor for this customer: its own rule's floor, else the tenant's minimum (markup basis). */
export function marginFloor(
  rules: MarginRule[],
  customerId: string | null,
  tenantMinimumPercent: number,
): number {
  const own = rules.find(
    (r) => r.scope === 'customer' && r.customerId === customerId && r.floorPercent !== null,
  );
  return own?.floorPercent ?? tenantMinimumPercent;
}

/**
 * Sell lines in fractional fils, then the option total rounded to the nearest `roundSellTo` (major units),
 * half up; the difference goes into the freight line so the lines add up to the total (D1).
 */
export function applyMargin(
  lines: CostLine[],
  rule: { markupType: 'percent' | 'fixed'; markupValue: number; minMarginMinor: number | null },
  roundSellTo: number,
  minorPerMajor = 100,
): { lines: OptionLine[]; totalMinor: number; costMinor: number; marginMinor: number } {
  const costMinor = lines.reduce((sum, l) => sum + l.costMinor, 0);
  let exact = lines.map((l) =>
    rule.markupType === 'percent' ? (l.costMinor * (100 + rule.markupValue)) / 100 : l.costMinor,
  );
  if (rule.markupType === 'fixed') exact = exact.map((v, i) => (i === 0 ? v + rule.markupValue : v));
  let sellExact = exact.reduce((sum, v) => sum + v, 0);
  if (rule.minMarginMinor !== null && sellExact - costMinor < rule.minMarginMinor) {
    const top = costMinor + rule.minMarginMinor - sellExact;
    exact = exact.map((v, i) => (i === 0 ? v + top : v));
    sellExact = costMinor + rule.minMarginMinor;
  }
  const step = roundSellTo * minorPerMajor;
  // Half up on the exact total; 1e-6 guards binary fractions such as 669,180.0000001.
  const totalMinor = Math.floor(sellExact / step + 0.5 + 1e-9) * step;
  const rest = exact.slice(1).map((v) => Math.floor(v + 0.5 + 1e-9));
  const freight = totalMinor - rest.reduce((sum, v) => sum + v, 0);
  return {
    lines: lines.map((l, i) => ({ ...l, sellMinor: i === 0 ? freight : rest[i - 1]! })),
    totalMinor,
    costMinor,
    marginMinor: totalMinor - costMinor,
  };
}

/**
 * "Can you do better?" (02 §3.6 edge case 11): the option again with its margin lowered to the floor,
 * or null when it is already at (or within one rounding step of) the floor. Costs never change; the AI
 * never decides a price.
 */
export function reviseToFloor(
  option: QuoteOption,
  floorPercent: number,
  roundSellTo: number,
): QuoteOption | null {
  const revised = applyMargin(
    option.lines.map(({ sellMinor: _sell, ...cost }) => cost),
    { markupType: 'percent', markupValue: floorPercent, minMarginMinor: null },
    roundSellTo,
  );
  if (revised.totalMinor >= option.totalMinor) return null;
  return {
    ...option,
    lines: revised.lines,
    totalMinor: revised.totalMinor,
    marginMinor: revised.marginMinor,
    markupPercent: markupPercent(revised.marginMinor, revised.costMinor),
  };
}

/** Margin ÷ cost as a percentage with one decimal (D2: the quote's "14%"). */
export function markupPercent(marginMinor: number, costMinor: number): number {
  return costMinor === 0 ? 0 : Math.round((marginMinor / costMinor) * 1000) / 10;
}

export type OptionOrder = 'cheapest_first' | 'fastest_first';
export type UsualPickRule = 'cheapest' | 'fastest' | 'direct' | 'no_pattern' | 'no_history';

const routingOf = (r: RateRow) =>
  r.viaCode
    ? `via ${r.viaName ?? r.viaCode}`
    : r.service === 'direct' || r.service === ''
      ? 'direct'
      : r.service;
const days = (n: number | null) => (n === null ? null : n === 1 ? '1 day' : `${n} days`);

export interface BuildOptionsInput extends PricingInput {
  rates: RateRow[];
  marginRules: MarginRule[];
  defaultMarkupPercent: number;
  roundSellTo: number;
  maxOptions: number;
  order: OptionOrder;
  usualPick: UsualPickRule;
}

/**
 * One option per rate, distinct by carrier and routing (the newest of duplicates, then the cheapest), ordered by the rule,
 * capped at `maxOptions`, lettered A, B, C, with the customer's usual pick recommended (else the cheapest).
 */
export function buildOptions(input: BuildOptionsInput): QuoteOption[] {
  const rule = marginRuleFor(input.marginRules, input) ?? {
    markupType: 'percent' as const,
    markupValue: input.defaultMarkupPercent,
    minMarginMinor: null,
  };
  // A rate in a currency without an exchange rate is left out (one bad row must not stop the lane);
  // when nothing is left the error names the currency.
  let lastError: PricingError | null = null;
  const priced = input.rates.flatMap((rate) => {
    try {
      const { lines, pivot } = costLines(rate, input);
      return [{ rate, pivot, ...applyMargin(lines, rule, input.roundSellTo) }];
    } catch (error) {
      if (!(error instanceof PricingError)) throw error;
      lastError = error;
      return [];
    }
  });
  if (priced.length === 0 && lastError) throw lastError;
  const distinct = new Map<string, (typeof priced)[number]>();
  for (const p of priced) {
    // A rate without a known carrier is its own option: unknown carriers are not one carrier.
    const key = `${p.rate.carrierName ?? `rate:${p.rate.id}`}|${routingOf(p.rate)}`;
    const seen = distinct.get(key);
    // Two overlapping rows for one carrier and routing: the newer one wins, then the cheaper (10-testing #29).
    const newer = seen && p.rate.validFrom > seen.rate.validFrom;
    const same = seen && p.rate.validFrom === seen.rate.validFrom;
    if (!seen || newer || (same && p.totalMinor < seen.totalMinor)) distinct.set(key, p);
  }
  const byPrice = (a: (typeof priced)[number], b: (typeof priced)[number]) => a.totalMinor - b.totalMinor;
  const bySpeed = (a: (typeof priced)[number], b: (typeof priced)[number]) =>
    (a.rate.transitDays ?? 99) - (b.rate.transitDays ?? 99) || byPrice(a, b);
  const ordered = [...distinct.values()]
    .sort(input.order === 'cheapest_first' ? byPrice : bySpeed)
    .slice(0, input.maxOptions);
  const cheapest = [...ordered].sort(byPrice)[0];
  const fastest = [...ordered].sort(bySpeed)[0];
  const direct = ordered.find((p) => routingOf(p.rate) === 'direct');
  const recommended =
    input.usualPick === 'fastest' ? fastest : input.usualPick === 'direct' ? (direct ?? cheapest) : cheapest;
  return ordered.map((p, i) => {
    const id = String.fromCharCode(65 + i);
    const routing = routingOf(p.rate);
    return {
      id,
      label: [`Option ${id}`, [routing, days(p.rate.transitDays)].filter(Boolean).join(', ')].join(' · '),
      routing,
      transitDays: p.rate.transitDays,
      carrier: p.rate.carrierName,
      currency: input.currency,
      costMinor: p.costMinor,
      totalMinor: p.totalMinor,
      marginMinor: p.marginMinor,
      markupPercent: markupPercent(p.marginMinor, p.costMinor),
      lines: p.lines,
      rateRefs: [p.rate.id],
      rateValidTo: p.rate.validTo,
      pivot: p.pivot,
      recommended: p === recommended,
    };
  });
}

/**
 * Margin rules for a quote priced in another currency (a customer's quote-currency rule, 02 §4.1): fixed
 * markups and minimum margins are amounts in the tenant's currency, so they move to the quote's currency;
 * percentages stay. A currency without a rate leaves the rule as it is (it is never chosen then).
 */
export function marginRulesIn(rules: MarginRule[], from: string, to: string, fx: FxTable): MarginRule[] {
  if (from === to) return rules;
  const move = (minor: number) => convertMinor(minor, from, to, fx) ?? minor;
  return rules.map((r) => ({
    ...r,
    markupValue: r.markupType === 'fixed' ? move(r.markupValue) : r.markupValue,
    minMarginMinor: r.minMarginMinor === null ? null : move(r.minMarginMinor),
  }));
}

/**
 * A customer's option order (a rule applied by code, 02 §4.1): the options move, their letters stay, so
 * "Option B · via Doha" is still Option B when it is listed first.
 */
export function presentOptions<T extends Pick<QuoteOption, 'totalMinor' | 'transitDays'>>(
  options: T[],
  order: OptionOrder,
): T[] {
  const byPrice = (a: T, b: T) => a.totalMinor - b.totalMinor;
  const bySpeed = (a: T, b: T) => (a.transitDays ?? 99) - (b.transitDays ?? 99) || byPrice(a, b);
  return [...options].sort(order === 'cheapest_first' ? byPrice : bySpeed);
}

/** Valid until the earlier of today + validity days and the earliest rate's end (02 §3.6 step 11). */
export function quoteValidUntil(
  today: string,
  validityDays: number,
  options: Pick<QuoteOption, 'rateValidTo'>[],
): string {
  const limit = addDays(today, validityDays);
  return options.reduce((min, o) => (o.rateValidTo < min ? o.rateValidTo : min), limit);
}

export interface QuoteCheck {
  kind: 'quote_rules' | 'margin_floor';
  field: string;
  result: 'pass' | 'warn' | 'fail';
  message: string;
}

/** The quote checks shown with the approval (02 §3.6 step 11): validity, hazardous, chargeable, margin floor. */
export function quoteChecks(input: {
  readyDate: string;
  validUntil: string;
  options: QuoteOption[];
  isHazardous: boolean;
  specialHandling: boolean;
  chargeableFormula: string;
  floorPercent: number;
  customerName: string | null;
  payloadWarning?: string | null;
}): QuoteCheck[] {
  const checks: QuoteCheck[] = [];
  const stale = input.options.filter((o) => o.rateValidTo < input.readyDate);
  checks.push(
    stale.length === 0
      ? {
          kind: 'quote_rules',
          field: 'validity',
          result: 'pass',
          message: 'Rates still valid on the ready date',
        }
      : {
          kind: 'quote_rules',
          field: 'validity',
          result: 'fail',
          message: `Rates for ${stale.map((o) => o.id).join(', ')} end before the ready date`,
        },
  );
  checks.push(
    input.isHazardous
      ? {
          kind: 'quote_rules',
          field: 'hazardous',
          result: 'fail',
          message: 'Hazardous cargo: a person prices it',
        }
      : input.specialHandling
        ? {
            kind: 'quote_rules',
            field: 'hazardous',
            result: 'warn',
            message: 'Not hazardous; special handling requested',
          }
        : {
            kind: 'quote_rules',
            field: 'hazardous',
            result: 'pass',
            message: 'Not hazardous; no special handling',
          },
  );
  checks.push({
    kind: 'quote_rules',
    field: 'chargeable_weight',
    result: input.payloadWarning ? 'warn' : 'pass',
    message: input.payloadWarning ?? input.chargeableFormula,
  });
  // On the exact margin, not the rounded one: 9.96% is below a 10% floor.
  const below = input.options.filter((o) =>
    o.costMinor > 0 ? (o.marginMinor / o.costMinor) * 100 < input.floorPercent : false,
  );
  const whose = input.customerName ? 'this customer’s' : 'the';
  checks.push(
    below.length === 0
      ? {
          kind: 'margin_floor',
          field: 'margin',
          result: 'pass',
          message: `Margin above ${whose} ${input.floorPercent}% floor`,
        }
      : {
          kind: 'margin_floor',
          field: 'margin',
          result: 'warn',
          message: `Margin below ${whose} ${input.floorPercent}% floor on option ${below.map((o) => o.id).join(', ')}`,
        },
  );
  return checks;
}
