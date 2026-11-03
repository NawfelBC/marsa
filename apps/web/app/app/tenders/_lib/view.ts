import type { Mode, TenderStatus } from '@marsa/core/enums';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { LOCODES } from '@marsa/core/locodes';
import { modeLabel } from '@marsa/core/shipments';
import {
  ASKED_NOTE,
  GAP_TEXT,
  type GapReason,
  type TenderField,
  type TenderMapping,
} from '@marsa/core/tender';
import type { Step, Tone } from '@marsa/ui';

// What the tender screens say (design/screens/Tenders and TenderDetail; 02 §3.12 UI): the status in
// words, the list's views, what a tender's lanes are, the lanes' views and gap groups, the mapping
// dropdowns, and the confirmed mapping read back from the review form.

export const STATUS: Record<TenderStatus, { text: string; tone: Tone }> = {
  uploaded: { text: 'Reading the file', tone: 'muted' },
  parsing: { text: 'Reading the file', tone: 'muted' },
  mapping_review: { text: 'Check the columns', tone: 'accent' },
  pricing: { text: 'Pricing', tone: 'muted' },
  review: { text: 'Ready for review', tone: 'accent' },
  completed: { text: 'Sent to customer', tone: 'ok' },
  failed: { text: 'Stopped', tone: 'crit' },
};

/** The list's views: open is everything not sent to the customer yet (a stopped tender included). */
export const TENDER_VIEWS = [
  { key: 'open', label: 'Open' },
  { key: 'sent', label: 'Sent to customer' },
  { key: 'all', label: 'All' },
] as const;
export type TenderView = (typeof TENDER_VIEWS)[number]['key'];

export const parseTenderView = (v: string | undefined): TenderView =>
  TENDER_VIEWS.find((x) => x.key === v)?.key ?? 'open';

export const inTenderView = (view: TenderView, status: TenderStatus) =>
  view === 'all' || (view === 'sent') === (status === 'completed');

const placeByCode = new Map(LOCODES.map((l) => [l.code, l.name]));
const fold = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * A lane's place as people know it: the port's name when it was found, with what the customer wrote when
 * that differs ("JEA"); the customer's words in quotes when no place was found ("TBA").
 */
export function placeOf(code: string | null, written: string): { name: string; written: string | null } {
  const name = code ? placeByCode.get(code) : undefined;
  if (!name) return { name: code ? written : `"${written}"`, written: null };
  return { name, written: fold(written) === fold(name) ? null : written };
}

const UNIT: Record<Mode, string> = {
  sea_fcl: 'per container',
  sea_lcl: 'per W/M',
  air: 'per kg',
  road: 'per truck',
};

/**
 * What a tender's lanes are ("Sea FCL", "into Jebel Ali", "USD per container"), from its lanes per mode and
 * destination. A destination is named when at least half the lanes go there (most tenders are imports
 * into one port); the unit only when there is one mode.
 */
export function tenderOutline(
  groups: Array<{ mode: Mode | null; destinationCode: string | null; lanes: number }>,
  currency: string | null,
): { modes: string | null; into: string | null; prices: string | null } {
  const total = groups.reduce((n, g) => n + g.lanes, 0);
  const modes = [...new Set(groups.map((g) => g.mode).filter((m): m is Mode => m !== null))];
  const perPlace = new Map<string, number>();
  for (const g of groups)
    if (g.destinationCode) perPlace.set(g.destinationCode, (perPlace.get(g.destinationCode) ?? 0) + g.lanes);
  const [top] = [...perPlace].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const topName = top && top[1] * 2 >= total ? placeByCode.get(top[0]) : undefined;
  return {
    modes: modes.length ? modes.map((m) => modeLabel(m, [], null, 'compact')).join(', ') : null,
    into: topName ? `into ${topName}` : null,
    prices: currency
      ? [currency, modes.length === 1 ? UNIT[modes[0]!] : null].filter(Boolean).join(' ')
      : null,
  };
}

/** The lanes' views on a tender (design/screens/TenderDetail, plus low margin from 02 §3.12 UI). */
export const LANE_VIEWS = [
  { key: 'all', label: 'All' },
  { key: 'priced', label: 'Priced' },
  { key: 'gaps', label: 'Gaps' },
  { key: 'asked', label: 'Partner rate requested' },
  { key: 'low_margin', label: 'Low margin' },
  { key: 'edited', label: 'Edited' },
] as const;
export type LaneView = (typeof LANE_VIEWS)[number]['key'];

export const parseLaneView = (v: string | undefined): LaneView =>
  LANE_VIEWS.find((x) => x.key === v)?.key ?? 'all';

interface LaneLike {
  source: string | null;
  edited: boolean;
  notes: string | null;
  sellPriceMinor: number | null;
  costPriceMinor: number | null;
}

/** Partners were asked for its rate (the note the Procurement Officer's request leaves on the lane). */
export const askedPartners = (l: { notes: string | null }) => (l.notes ?? '').startsWith(ASKED_NOTE);

/** Whether a lane is in a view; low margin is a markup under `lowMarkup` percent (D2: margin ÷ cost). */
export function inLaneView(view: LaneView, l: LaneLike, lowMarkup: number): boolean {
  switch (view) {
    case 'priced':
      return l.source !== 'gap';
    case 'gaps':
      return l.source === 'gap';
    case 'asked':
      return askedPartners(l);
    case 'edited':
      return l.edited;
    case 'low_margin':
      return (
        l.sellPriceMinor !== null &&
        l.costPriceMinor !== null &&
        l.costPriceMinor > 0 &&
        ((l.sellPriceMinor - l.costPriceMinor) * 100) / l.costPriceMinor < lowMarkup
      );
    default:
      return true;
  }
}

export function laneViewCounts(lanes: LaneLike[], lowMarkup: number): Record<LaneView, number> {
  const counts = Object.fromEntries(LANE_VIEWS.map((v) => [v.key, 0])) as Record<LaneView, number>;
  for (const l of lanes) for (const v of LANE_VIEWS) if (inLaneView(v.key, l, lowMarkup)) counts[v.key]++;
  return counts;
}

/** The gap groups, in the order a person works them: what partners can price first. */
const GAP_GROUPS: Array<{ reasons: GapReason[]; title: string }> = [
  { reasons: ['no_rate'], title: 'No rate on file' },
  { reasons: ['expired_rate'], title: 'Rate expired' },
  { reasons: ['unsupported_equipment'], title: 'Equipment we don’t price' },
  { reasons: ['location_unclear'], title: 'Place unclear' },
  { reasons: ['mode_unknown'], title: 'Mode not given' },
];

/** Gap lanes grouped by reason ("No rate on file · 7 lanes"); an unknown reason goes last, as "Other". */
export function gapGroups<L extends { gapReason: string | null }>(
  lanes: L[],
): Array<{ title: string; lanes: L[] }> {
  const known = new Set(GAP_GROUPS.flatMap((g) => g.reasons as string[]));
  return [
    ...GAP_GROUPS.map((g) => ({
      title: g.title,
      lanes: lanes.filter((l) => (g.reasons as string[]).includes(l.gapReason ?? '')),
    })),
    { title: 'Other', lanes: lanes.filter((l) => !known.has(l.gapReason ?? '')) },
  ].filter((g) => g.lanes.length > 0);
}

const GAP_TONE: Record<GapReason, Tone> = {
  no_rate: 'warn',
  expired_rate: 'warn',
  unsupported_equipment: 'muted',
  location_unclear: 'crit',
  mode_unknown: 'warn',
};

/**
 * Why a lane is a gap, as its status ("No rate for this lane"; "Asked partners (RR-1041)" once asked),
 * and the rest of its note as detail ("Rate expired 2026-10-01", "same lane as row 12").
 */
export function gapLine(l: { gapReason: string | null; notes: string | null }): {
  text: string;
  tone: Tone;
  detail: string | null;
} {
  const reason = (l.gapReason ?? '') as GapReason;
  const base = GAP_TEXT[reason] ?? l.gapReason ?? 'Gap';
  const parts = (l.notes ?? '').split(' · ').filter(Boolean);
  if (askedPartners(l)) {
    const [asked, ...rest] = parts;
    return { text: asked!, tone: 'info', detail: rest.filter((p) => p !== base).join(' · ') || null };
  }
  return {
    text: base,
    tone: GAP_TONE[reason] ?? 'warn',
    detail: parts.filter((p) => p !== base).join(' · ') || null,
  };
}

/** "138 of 150". */
export const pricedOf = (priced: number, lanes: number) =>
  `${formatNumber(priced)} of ${formatNumber(lanes)}`;

/** The step a tender is on (1–4). A failed tender shows the step it failed in by what it already has. */
export function stepOf(status: TenderStatus, hasLanes: boolean): number {
  switch (status) {
    case 'uploaded':
    case 'parsing':
    case 'mapping_review':
      return 1;
    case 'pricing':
      return 2;
    case 'review':
      return 3;
    case 'completed':
      return 4;
    default:
      return hasLanes ? 3 : 1;
  }
}

/**
 * The four steps as the design names them, each with where it stands: the columns, the pricing (live
 * while it runs), the gaps to review, and the cover email a manager approves.
 */
export function tenderSteps(t: {
  status: TenderStatus;
  laneCount: number;
  pricedCount: number;
  gapCount: number;
  hasLanes: boolean;
  /** A submission waits for its approval. */
  submitting: boolean;
}): Step[] {
  const step = stepOf(t.status, t.hasLanes);
  const state = (n: number): Step['state'] =>
    n < step || t.status === 'completed' ? 'done' : n === step ? 'now' : 'todo';
  const lanes = (n: number) => `${formatNumber(n)} ${n === 1 ? 'lane' : 'lanes'}`;
  return [
    {
      key: 'columns',
      label: 'Columns mapped',
      state: state(1),
      meta:
        step > 1
          ? 'Suggested columns confirmed'
          : t.status === 'mapping_review'
            ? `${lanes(t.laneCount)} found: check the columns`
            : 'Reading the file',
    },
    {
      key: 'pricing',
      label: 'Lanes priced',
      state: state(2),
      meta:
        step > 2
          ? `${pricedOf(t.pricedCount, t.laneCount)} from your rates`
          : step === 2
            ? `${pricedOf(t.pricedCount + t.gapCount, t.laneCount)} done`
            : 'From your rates',
    },
    {
      key: 'gaps',
      label: 'Review gaps',
      state: state(3),
      meta:
        step < 3
          ? 'Gaps go to a person or your partners'
          : t.gapCount === 0
            ? 'Every lane priced'
            : t.status === 'completed'
              ? `${lanes(t.gapCount)} sent unpriced`
              : `${lanes(t.gapCount)} ${t.gapCount === 1 ? 'needs' : 'need'} a person`,
    },
    {
      key: 'send',
      label: 'Send to customer',
      state: state(4),
      meta:
        t.status === 'completed'
          ? 'Sent with the cover email'
          : t.submitting
            ? 'The cover email waits for approval'
            : 'Manager approves the cover email',
    },
  ];
}

/** Working: the page refreshes itself until the worker is done. */
export const isWorking = (status: TenderStatus) =>
  status === 'uploaded' || status === 'parsing' || status === 'pricing';

export const FIELD_OPTIONS: Array<{ value: TenderField | 'price' | ''; label: string }> = [
  { value: '', label: 'Not used' },
  { value: 'origin', label: 'Origin' },
  { value: 'destination', label: 'Destination' },
  { value: 'originCountry', label: 'Origin country' },
  { value: 'destinationCountry', label: 'Destination country' },
  { value: 'mode', label: 'Mode' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'volume', label: 'Volume' },
  { value: 'volumeUnit', label: 'Volume unit' },
  { value: 'currency', label: 'Currency' },
  { value: 'price', label: 'Price to fill' },
  { value: 'transitTime', label: 'Transit time to fill' },
  { value: 'remarks', label: 'Remarks' },
];

export const MODE_OPTIONS: Array<{ value: Mode; label: string }> = [
  { value: 'sea_fcl', label: 'Sea FCL' },
  { value: 'sea_lcl', label: 'Sea LCL' },
  { value: 'air', label: 'Air' },
  { value: 'road', label: 'Road' },
];

/** The field of each column as the review form starts: the mapping's own choices. */
export function fieldsOf(m: TenderMapping): Record<number, string> {
  const out: Record<number, string> = {};
  for (const [field, column] of Object.entries(m.columns)) if (column !== undefined) out[column] = field;
  for (const p of m.prices) out[p.column] = 'price';
  return out;
}

export interface SheetChoice {
  name: string;
  include: boolean;
  headerRow: number;
  fields: Record<string, string>;
  defaultMode: Mode | null;
}

/**
 * The mapping a person confirmed. A price column's band is its header when the sheet has several (the
 * weight bands, "20'" and "40'"), none when there is one.
 */
export function mappingFromChoice(choice: SheetChoice, headers: string[]): TenderMapping {
  const columns: Partial<Record<TenderField, number>> = {};
  const priceColumns: number[] = [];
  for (const [col, field] of Object.entries(choice.fields)) {
    const c = Number(col);
    if (!Number.isInteger(c) || c < 0) continue;
    if (field === 'price') priceColumns.push(c);
    else if (field && columns[field as TenderField] === undefined) columns[field as TenderField] = c;
  }
  priceColumns.sort((a, b) => a - b);
  return {
    sheet: choice.name,
    headerRow: choice.headerRow,
    columns,
    prices: priceColumns.map((c) => ({
      column: c,
      band: priceColumns.length > 1 ? (headers[c] ?? null) : null,
    })),
    defaultMode: columns.mode === undefined ? choice.defaultMode : null,
  };
}

/** "USD 2,303", per band when a lane has several ("Min USD 342 · +45 USD 11.06"). */
export function priceText(
  prices: Array<{ band: string | null; sellMinor: number }>,
  currency: string | null,
): string | null {
  if (!prices.length || !currency) return null;
  return prices.map((p) => `${p.band ? `${p.band} ` : ''}${formatMoney(p.sellMinor, currency)}`).join(' · ');
}

/** Margin ÷ cost (D2), one decimal; null without a cost. */
export function markupOf(sellMinor: number | null, costMinor: number | null): number | null {
  if (sellMinor === null || costMinor === null || costMinor <= 0) return null;
  return Math.round(((sellMinor - costMinor) / costMinor) * 1000) / 10;
}
