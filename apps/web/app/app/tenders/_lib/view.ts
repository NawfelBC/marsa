import type { Mode, TenderStatus } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { GAP_TEXT, type GapReason, type TenderField, type TenderMapping } from '@marsa/core/tender';

// What the tender screens say (02 §3.12 UI, built in the kit): the status in words, the four steps, the
// mapping dropdowns, and the confirmed mapping read back from the review form.

export const STATUS: Record<TenderStatus, { text: string; tone: 'ok' | 'warn' | 'crit' | 'muted' | 'info' }> =
  {
    uploaded: { text: 'Reading the file', tone: 'info' },
    parsing: { text: 'Reading the file', tone: 'info' },
    mapping_review: { text: 'Check the columns', tone: 'warn' },
    pricing: { text: 'Pricing', tone: 'info' },
    review: { text: 'Ready to review', tone: 'ok' },
    completed: { text: 'Submitted', tone: 'muted' },
    failed: { text: 'Stopped', tone: 'crit' },
  };

export const STEPS = ['Columns', 'Pricing', 'Review', 'Output'] as const;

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

export const gapText = (reason: string | null) => (reason ? (GAP_TEXT[reason as GapReason] ?? reason) : null);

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
