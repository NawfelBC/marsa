import { LEG_LABEL, legWords, SUPPLIER_TYPE_LABEL, type Leg, type LegPlan } from '@marsa/core/freight';
import { formatMoney } from '@marsa/core/format';
import type { Mode } from '@marsa/core/enums';
import type { LegRow } from '../../_components/leg-plan';

// The leg plan in words for the screens (M15, B260): each leg, and who prices it.

const BASIS: Record<string, string> = {
  per_container: 'per container',
  per_shipment: 'per shipment',
  per_kg: 'per kg',
};

export function legRows(
  plan: LegPlan,
  mode: Mode,
  homeCountry: string,
  asked: Array<{ leg: string; name: string }>,
): LegRow[] {
  return plan.legs.map((l) => {
    const words = legWords(l, mode, homeCountry);
    const label =
      l.key === 'bundle' ? words.charAt(0).toUpperCase() + words.slice(1) : LEG_LABEL[l.key as Leg];
    if (l.source === 'own_tariff' && l.own)
      return {
        key: l.key,
        label,
        who: `Your own tariff: ${formatMoney(l.own.amountMinor, l.own.currency)} ${BASIS[l.own.basis] ?? ''}`.trim(),
      };
    const names = asked.filter((a) => a.leg === l.key).map((a) => a.name);
    return {
      key: l.key,
      label,
      who: names.length
        ? `${names.length} asked: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`
        : l.supplierTypes.map((t) => SUPPLIER_TYPE_LABEL[t]).join(', '),
    };
  });
}

/** The legs the company has its own price for, in words, for "Change the plan". */
export function ownTariffWords(
  own: Array<{ leg: string; modes: string[]; amountMinor: number; currency: string; basis: string }>,
  mode: Mode,
): Partial<Record<Leg, string>> {
  return Object.fromEntries(
    own
      .filter((t) => (t.modes.length === 0 || t.modes.includes(mode)) && t.amountMinor > 0)
      .map((t) => [t.leg, `${formatMoney(t.amountMinor, t.currency)} ${BASIS[t.basis] ?? ''}`.trim()]),
  );
}
