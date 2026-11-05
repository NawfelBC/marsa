import type { RateUnit } from '../enums';
import { formatAmount, formatMoney } from '../format';
import { LOCODES } from '../locodes';
import type { RateBreak, Surcharge, SurchargeBasis } from './rates';

// One rate sheet's rows as a person checks them against the carrier's file (Settings › Rate sheets › a
// sheet): the price per unit, every weight break, the minimum and the surcharges, as stored.

export type RateForWords = {
  unit: RateUnit;
  breaks: RateBreak[];
  minChargeMinor: number | null;
  currency: string;
  surcharges: Surcharge[];
};

const PER: Record<RateUnit, string | null> = {
  per_kg: 'kg',
  per_cbm: 'cbm',
  per_wm: 'W/M',
  per_20: '20GP',
  per_40: '40GP',
  per_40hc: '40HC',
  per_shipment: null,
};

const SURCHARGE_PER: Record<Exclude<SurchargeBasis, 'percent_of_freight'>, string | null> = {
  per_kg: 'kg',
  per_cbm: 'cbm',
  per_wm: 'W/M',
  per_container: 'container',
  per_shipment: null,
};

const money = (minor: number, currency: string) => formatMoney(minor, currency, { decimals: 'always' });

export function rateInWords(rate: RateForWords): {
  price: string;
  breaks: string | null;
  minimum: string | null;
  surcharges: string | null;
} {
  // A band at 0 is a break the carrier does not sell (as the pricing engine reads it).
  const bands = rate.breaks.filter((b) => b.priceMinor > 0).sort((a, b) => a.minQty - b.minQty);
  const per = PER[rate.unit];
  const first = bands[0];
  const qty = (n: number) => `+${new Intl.NumberFormat('en-US').format(n)}${per ? ` ${per}` : ''}`;
  return {
    price: first ? `${money(first.priceMinor, rate.currency)}${per ? `/${per}` : ''}` : 'No price',
    breaks:
      bands.length > 1
        ? bands
            .map(
              (b) =>
                `${b.minQty === 0 ? 'Normal' : qty(b.minQty)} ${formatAmount(b.priceMinor, rate.currency, { decimals: 'always' })}`,
            )
            .join(' · ')
        : null,
    minimum: rate.minChargeMinor ? `Min ${money(rate.minChargeMinor, rate.currency)}` : null,
    surcharges: rate.surcharges.length
      ? rate.surcharges
          .map((s) => {
            if (s.basis === 'percent_of_freight') return `${s.code} ${s.percent ?? 0}% of freight`;
            const unit = SURCHARGE_PER[s.basis];
            return `${s.code} ${money(s.amountMinor, s.currency)}${unit ? `/${unit}` : ''}`;
          })
          .join(' · ')
      : null,
  };
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/**
 * The codes of the places whose name or alias contains these words ("rotterdam" → NLRTM), so a search
 * of rates stored as UN/LOCODEs finds them by the names people type. Under three letters: none.
 */
export function locodesNamed(text: string): string[] {
  const words = fold(text);
  if (words.length < 3) return [];
  return LOCODES.filter((l) => [l.name, ...l.aliases].some((n) => fold(n).includes(words))).map(
    (l) => l.code,
  );
}
