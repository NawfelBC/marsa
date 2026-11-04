import type { PromptOutput } from '@marsa/ai';
import type { Mode, RateUnit } from '@marsa/core/enums';
import {
  containerSizeIn,
  containerUnit,
  type Offer,
  type OfferBasis,
  type OfferLine,
} from '@marsa/core/freight';
import { currencyExponent } from '@marsa/core/format';
import { resolveLocation } from '@marsa/core/locations';
import { DEFAULT_AI_THRESHOLDS } from '@marsa/core/thresholds';

// From the AI's reading of a supplier's reply to the offer code compares (B252), and from that offer to a
// price in rate memory (B256). Pure: the amounts are the supplier's own (checked against their text by
// `checkRateReply` before they get here), converted to minor units; nothing is filled in.

type Parsed = PromptOutput<'rates.parse_reply'>;

const minor = (amount: number, currency: string) => Math.round(amount * 10 ** currencyExponent(currency));
const iso = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** The offer in the reply, or null when it holds no priced line and no usable total. */
export function offerFromParse(p: Parsed): Offer | null {
  const currency = p.currency.value?.toUpperCase() ?? null;
  const lines: OfferLine[] = [];
  for (const l of p.lines) {
    if (l.amount.value === null) continue;
    const cur = (l.currency.value ?? currency ?? '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) continue;
    lines.push({
      kind: l.kind,
      name: l.description.value ?? 'Charge',
      amountMinor: minor(l.amount.value, cur),
      currency: cur,
      basis: (l.basis.value ?? 'unknown') as OfferBasis,
      source: l.amount.source.quote,
      size: containerSizeIn(`${l.description.value ?? ''} ${l.amount.source.quote ?? ''}`),
    });
  }
  // An all-in total written without a breakdown is one freight line, local charges included as said.
  const total = p.total.confidence >= DEFAULT_AI_THRESHOLDS.review ? p.total.value : null;
  if (lines.length === 0 && total !== null && currency)
    lines.push({
      kind: 'freight',
      name: 'All-in price',
      amountMinor: minor(total, currency),
      currency,
      basis: 'per_shipment',
      source: p.total.source.quote,
    });
  if (lines.length === 0) return null;
  const via = p.transshipmentPort.value;
  return {
    lines,
    currency,
    validUntil: { value: iso(p.validUntil.value), source: p.validUntil.source.quote },
    transitDays: { value: p.transitDays.value, source: p.transitDays.source.quote },
    via: {
      value: via,
      source: p.transshipmentPort.source.quote,
      code: via ? resolveLocation(via, 'sea_fcl') : null,
    },
    truckingLeg: { value: p.truckingLeg.value, source: p.truckingLeg.source.quote },
    freeDays: { value: p.freeDays.value, source: p.freeDays.source.quote },
    localChargesIncluded: p.localChargesIncluded.value === true,
    conditions: p.conditions,
    exclusions: p.exclusions,
  };
}

/** The basis of a surcharge as rate memory stores it, or null when it cannot be stored. */
function surchargeBasis(
  b: OfferBasis,
): 'per_kg' | 'per_container' | 'per_shipment' | 'per_cbm' | 'per_wm' | null {
  if (b === 'per_bl') return 'per_shipment';
  if (b === 'unknown') return null;
  return b;
}

/**
 * The offer as one bought price in rate memory: its freight per unit and its surcharges, only when it
 * has one freight line in one unit code can name (an FCL offer for one container size, a per-kg air
 * rate…). Local charges stay with the offer: rate memory keeps the lane's price.
 */
export function observationOfOffer(
  offer: Offer,
  ctx: { mode: Mode; containers: Array<{ type: string }> },
): {
  unit: RateUnit;
  equipment: string | null;
  priceMinor: number;
  currency: string;
  surcharges: Array<{
    code: string;
    name: string;
    basis: NonNullable<ReturnType<typeof surchargeBasis>>;
    amountMinor: number;
    currency: string;
  }>;
} | null {
  const freight = offer.lines.filter((l) => l.kind === 'freight');
  if (freight.length !== 1) return null;
  const f = freight[0]!;
  let unit: RateUnit | null = null;
  let equipment: string | null = null;
  if (ctx.mode === 'sea_fcl') {
    const sizes = [...new Set(ctx.containers.map((c) => containerUnit(c.type)))];
    if (f.basis !== 'per_container' || sizes.length !== 1 || !sizes[0]) return null;
    unit = sizes[0];
    equipment = unit === 'per_20' ? '20GP' : unit === 'per_40' ? '40GP' : '40HC';
  } else if (
    f.basis === 'per_kg' ||
    f.basis === 'per_cbm' ||
    f.basis === 'per_wm' ||
    f.basis === 'per_shipment'
  ) {
    unit = f.basis;
  } else return null;
  const surcharges = offer.lines
    .filter((l) => l.kind === 'surcharge' && l.currency === f.currency)
    .flatMap((l) => {
      const basis = surchargeBasis(l.basis);
      return basis
        ? [
            {
              code:
                l.name
                  .toUpperCase()
                  .replace(/[^A-Z0-9]+/g, '_')
                  .slice(0, 30) || 'SURCHARGE',
              name: l.name,
              basis,
              amountMinor: l.amountMinor,
              currency: l.currency,
            },
          ]
        : [];
    });
  return { unit, equipment, priceMinor: f.amountMinor, currency: f.currency, surcharges };
}

/**
 * A stored reply's offer. Replies read before B252 (and the seed's) have only price lines: each is
 * freight, the agent's price being all-in as they were asked for it.
 */
export function offerOfResponse(r: {
  offer: unknown;
  priceLines: Array<Record<string, unknown>> | null;
  totalMinor: number | null;
  currency: string | null;
  validUntil: string | null;
  transitDays: number | null;
}): Offer | null {
  if (r.offer && typeof r.offer === 'object' && Array.isArray((r.offer as Offer).lines))
    return r.offer as Offer;
  const lines: OfferLine[] =
    r.totalMinor !== null && r.currency
      ? [
          {
            kind: 'freight',
            name: 'All-in price',
            amountMinor: r.totalMinor,
            currency: r.currency,
            basis: 'per_shipment',
            source: null,
          },
        ]
      : (r.priceLines ?? []).flatMap((l) =>
          typeof l.amountMinor === 'number' && typeof l.currency === 'string' && l.currency
            ? [
                {
                  kind: 'freight' as const,
                  name: String(l.description ?? 'Charge'),
                  amountMinor: l.amountMinor,
                  currency: l.currency,
                  basis: (typeof l.basis === 'string' ? l.basis : 'unknown') as OfferBasis,
                  source: null,
                },
              ]
            : [],
        );
  if (lines.length === 0) return null;
  const stated = <T>(value: T | null) => ({ value, source: null });
  return {
    lines,
    currency: r.currency,
    validUntil: stated(r.validUntil),
    transitDays: stated(r.transitDays),
    via: { value: null, source: null, code: null },
    truckingLeg: stated(null),
    freeDays: stated(null),
    localChargesIncluded: true,
    conditions: [],
    exclusions: [],
  };
}
