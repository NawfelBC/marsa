import { formatMoney } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';

// Customer figures in words (02 §2.13): balances per currency, the last shipment as a local day count,
// a search that matches the name people use.

export interface Balance {
  currency: string;
  openMinor: number;
  overdueMinor: number;
}

/** "AED 12,400" or "AED 12,400 · USD 1,200"; null when nothing is owed. */
export function balanceText(balances: Balance[], pick: 'openMinor' | 'overdueMinor'): string | null {
  const parts = balances.filter((b) => b[pick] > 0).map((b) => formatMoney(b[pick], b.currency));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** "Today", "Yesterday", "12 days ago", counted in the tenant's calendar days; null when never. */
export function lastShipmentText(at: Date | null, now: Date, timeZone: string): string | null {
  if (!at) return null;
  const day = (d: Date) => Date.parse(`${localDateString(d, timeZone)}T00:00:00Z`);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** A case- and accent-blind match on the display name, the city or the country. */
export function matchesSearch(
  c: { name: string; city: string | null; country: string | null },
  q: string | undefined,
): boolean {
  const needle = fold(q ?? '');
  if (!needle) return true;
  return [displayOrganizationName(c.name), c.name, c.city ?? '', c.country ?? ''].some((v) =>
    fold(v).includes(needle),
  );
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export const QUOTE_STATUS: Record<string, { label: string; tone: 'accent' | 'ok' | 'muted' | 'warn' }> = {
  extracting: { label: 'Reading', tone: 'muted' },
  pricing: { label: 'Pricing', tone: 'muted' },
  needs_rates: { label: 'Waiting for rates', tone: 'warn' },
  draft: { label: 'Drafted', tone: 'accent' },
  pending_approval: { label: 'Waiting for approval', tone: 'accent' },
  sent: { label: 'Sent', tone: 'muted' },
  won: { label: 'Won', tone: 'ok' },
  lost: { label: 'Lost', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

const MODE: Record<string, string> = { air: 'Air', sea_fcl: 'Sea FCL', sea_lcl: 'Sea LCL', road: 'Road' };

/** "10% · floor 8%" applied to "Air" or "DXB → FRA" or "All their quotes". */
export function marginRuleText(r: {
  scope: string;
  mode: string | null;
  originCode: string | null;
  destinationCode: string | null;
  markupValue: number;
  floorPercent: number | null;
}): { appliesTo: string; margin: string } {
  const appliesTo =
    r.scope === 'lane'
      ? `${r.originCode ?? '—'} → ${r.destinationCode ?? '—'}`
      : r.mode
        ? (MODE[r.mode] ?? r.mode)
        : 'All their quotes';
  return {
    appliesTo,
    margin: `${r.markupValue}%${r.floorPercent === null ? '' : ` · floor ${r.floorPercent}%`}`,
  };
}

/** Comma- or line-separated values from a form field, trimmed, without blanks or repeats. */
export function listField(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,\n]/)
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
}
