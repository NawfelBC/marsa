import { FIELD_LABELS, shortType, type CrossField } from '@marsa/core/crosscheck';
import { documentLabel, unclearPaths } from '@marsa/core/crosscheck-sources';
import { formatContainerNumber } from '@marsa/core/shipments';

// The Document cross-check screen's content (02 §2.7), built only from stored `checks` rows and the
// compared documents: results come from code, never from the AI.

export interface StoredCheckRow {
  id: string;
  field: string | null;
  result: 'pass' | 'warn' | 'fail';
  status: 'open' | 'resolved' | 'dismissed';
  resolution: string | null;
  message: string;
  details: Record<string, unknown>;
}

export interface ComparedDocument {
  id: string;
  docType: string;
  isDraft: boolean;
  createdAt: Date;
  senderName: string | null;
  senderOrgId?: string | null;
  fromName: string | null;
  extracted?: unknown;
  status?: string;
}

type StoredValue = {
  documentId: string | null;
  docType: string;
  label: string;
  value: unknown;
  unit?: string;
  path?: string;
  source?: { page: number | null; quote: string | null };
};

/** A value a person may correct on a document (02 §3.2 edge case 12). */
export interface Correctable {
  path: string;
  label: string;
  current: string;
  numeric: boolean;
}

export interface Cell {
  text: string;
  /** The evidence the value was read from: where the X-ray finds it on the page. */
  quote: string | null;
  page: number | null;
  /** This document's value is the odd one out. */
  odd: boolean;
}

export interface FieldRow {
  id: string;
  field: string;
  label: string;
  /** What the newest comparison found. */
  state: 'match' | 'mismatch' | 'check' | 'corrected' | 'accepted';
  chip: string;
  cells: Map<string, Cell>;
  /** A short line for the phone list ("Gulf Steel Works LLC, on all 3"). */
  summary: string;
  mono: boolean;
}

export interface DocColumn {
  id: string;
  label: string;
  /** "B/L", "Packing", "Invoice" for the phone value boxes. */
  short: string;
  /** "draft B/L", "packing list", "invoice" in running text. */
  prose: string;
  from: string | null;
  received: Date;
  /** The document's own date (issue or invoice date), "2026-10-26". */
  dated: string | null;
}

export interface CheckView {
  columns: DocColumn[];
  /** Rows the table shows: every mismatch, then the main fields that match. */
  rows: FieldRow[];
  /** Every compared field (the X-ray lists them all). */
  compared: FieldRow[];
  /** "notify party, vessel, port of loading, Incoterm (CFR)". */
  moreMatches: string[];
  fieldCount: number;
  matchCount: number;
  openMismatches: FieldRow[];
  /** The value the other documents agree on and who agrees, for the suggested fix. */
  fix: {
    field: string;
    value: string;
    agreeing: string[];
    suspect: DocColumn | null;
    swapped: boolean;
  } | null;
  /** Lines of each document worth showing, with the parts to mark. */
  /** Documents with values read too unclearly to use (06 §8.3), for a person to confirm. */
  needsReview: Array<{ id: string; label: string; fields: Correctable[] }>;
  previews: Array<{
    column: DocColumn;
    lines: Array<{ text: string; marks: string[] }>;
    correctable: Correctable[];
  }>;
}

const MONO_FIELDS = new Set(['containers', 'hs_code', 'bl_number', 'invoice_reference']);
// Fields that match are listed in the table in this order; the rest join the "more fields match" line.
const MAIN_FIELDS = [
  'shipper',
  'consignee',
  'containers',
  'packages',
  'gross_weight',
  'net_weight',
  'volume',
  'description',
  'hs_code',
  'port_of_discharge',
];
const ORDER = [
  ...MAIN_FIELDS,
  'notify_party',
  'vessel',
  'port_of_loading',
  'incoterm',
  'country_of_origin',
  'invoice_reference',
  'bl_number',
  'currency',
  'shipment_reference',
];
const DOC_ORDER = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'packing_list',
  'commercial_invoice',
  'certificate_of_origin',
  'arrival_notice',
  'delivery_order',
];
const SHORT: Record<string, string> = {
  bill_of_lading: 'B/L',
  sea_waybill: 'Waybill',
  air_waybill: 'AWB',
  packing_list: 'Packing',
  commercial_invoice: 'Invoice',
  certificate_of_origin: 'Origin',
  arrival_notice: 'Notice',
  delivery_order: 'D/O',
};

const PROSE: Record<string, string> = {
  bill_of_lading: 'B/L',
  sea_waybill: 'sea waybill',
  air_waybill: 'air waybill',
  packing_list: 'packing list',
  commercial_invoice: 'invoice',
  certificate_of_origin: 'certificate of origin',
  arrival_notice: 'arrival notice',
  delivery_order: 'delivery order',
};

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });

const KEEP_UPPER = new Set([
  'LLC',
  'FZE',
  'FZCO',
  'FZC',
  'WLL',
  'PLC',
  'UAE',
  'USA',
  'UK',
  'CFR',
  'CIF',
  'FOB',
  'EXW',
  'DAP',
  'DDP',
  'GCC',
  'MSC',
]);
const NAME_FIELDS = new Set([
  'shipper',
  'consignee',
  'notify_party',
  'port_of_loading',
  'port_of_discharge',
  'vessel',
]);

/**
 * Documents print in capitals; the table reads them in normal case ("WELDED STEEL PIPES" → "Welded steel
 * pipes", "MUNDRA, INDIA" → "Mundra, India"). Evidence lines keep the document's own text.
 */
export function readable(field: string, text: string): string {
  if (!/[A-Z]/.test(text) || /[a-z]/.test(text)) return text;
  if (field === 'description') return text.charAt(0) + text.slice(1).toLowerCase();
  if (!NAME_FIELDS.has(field)) return text;
  if (field === 'vessel') return text;
  return text.replace(/[A-Z0-9][A-Z0-9'&.-]*/g, (w) =>
    KEEP_UPPER.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase(),
  );
}

/** How a value reads in a cell: "18,400 kg", "42 bundles", "MSKU 4821930 / 0094412" (container numbers
 * in the one display format used everywhere else, D27). */
export function cellText(field: string, v: StoredValue): string {
  const value = v.value;
  if (value === null || value === undefined) return '—';
  if (field === 'containers') {
    const list = Array.isArray(value) ? value : [value];
    return list
      .map((c) => {
        if (c && typeof c === 'object') {
          const o = c as { number?: unknown; seal?: unknown };
          const number = formatContainerNumber(String(o.number ?? ''));
          return o.seal ? `${number} / ${String(o.seal)}` : number;
        }
        return formatContainerNumber(String(c));
      })
      .join(', ');
  }
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'number') {
    if (field === 'gross_weight' || field === 'net_weight') return `${fmt(value)} kg`;
    if (field === 'volume') return `${fmt(value)} cbm`;
    if (field === 'packages' && v.unit) return `${fmt(value)} ${v.unit}`;
    return fmt(value);
  }
  if (typeof value === 'object') return String((value as { ref?: unknown }).ref ?? JSON.stringify(value));
  return readable(field, String(value));
}

function stateOf(row: StoredCheckRow): FieldRow['state'] {
  const current = (row.details.currentResult as string | undefined) ?? row.result;
  if (row.status === 'resolved' && row.result !== 'pass') {
    return row.resolution === 'corrected_document' ? 'corrected' : 'accepted';
  }
  if (current === 'pass') return 'match';
  return row.status === 'open' && current === 'fail' ? 'mismatch' : 'check';
}

const CHIP: Record<FieldRow['state'], (row: StoredCheckRow) => string> = {
  match: () => 'Match',
  mismatch: (r) => r.message,
  check: (r) => r.message,
  corrected: () => 'Corrected',
  accepted: () => 'Accepted as correct',
};

/** "Gulf Steel Works LLC, on all 3" / "7306.30 · B/L and invoice" / "Welded steel pipes (invoice adds "galvanised")". */
function summaryOf(field: string, values: StoredValue[], columns: DocColumn[]): string {
  const ordered = columns
    .map((c) => values.find((v) => v.documentId === c.id))
    .filter((v): v is StoredValue => v !== undefined);
  const texts = ordered.map((v) => cellText(field, v));
  const nameOf = (v: StoredValue) =>
    columns.find((c) => c.id === v.documentId)?.prose.replace(/^draft /, '') ?? shortType(v.docType);
  const key = (t: string) => t.toLowerCase();
  const distinct = [...new Map(texts.map((t) => [key(t), t])).values()];
  if (distinct.length === 1) {
    return ordered.length === columns.length && ordered.length > 1
      ? `${distinct[0]}, on all ${ordered.length}`
      : `${distinct[0]} · ${joinWords(ordered.map(nameOf))}`;
  }
  if (distinct.length === 2) {
    const [a, b] = distinct as [string, string];
    const longer = a.length > b.length ? a : b;
    const shorter = longer === a ? b : a;
    if (key(longer).startsWith(key(shorter))) {
      const extra = longer.slice(shorter.length).replace(/^[\s,;:-]+/, '');
      const who = ordered.filter((_v, i) => key(texts[i]!) === key(longer)).map(nameOf);
      return `${shorter} (${joinWords(who)} adds "${extra}")`;
    }
  }
  return ordered.map((v, i) => `${texts[i]} (${nameOf(v)})`).join(' · ');
}

function joinWords(w: string[]): string {
  return w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)}`;
}

/** "totals.grossWeightKg" → "Gross weight", "shipper.name" → "Shipper", "containers.0.number" → "Container number". */
export function pathLabel(path: string): string {
  const parts = path.split('.').filter((p) => !/^\d+$/.test(p) && p !== 'totals');
  const last = parts.at(-1) ?? path;
  const base = last === 'name' && parts.length > 1 ? parts.at(-2)! : last;
  const known: Record<string, string> = {
    blNumber: 'B/L number',
    awbNumber: 'AWB number',
    hawbNumber: 'House AWB number',
    hsCode: 'HS code',
    doNumber: 'D/O number',
  };
  if (known[base]) return known[base]!;
  const words = base
    .replace(/(KgTotal|Kg|CbmTotal|Cbm|Total)$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  const singular =
    parts.length > 1 && parts[0] === 'containers' && last !== 'name' ? `container ${words}` : words;
  return singular.charAt(0).toUpperCase() + singular.slice(1);
}

function fieldAt(data: unknown, path: string): { value: unknown } | null {
  let node: unknown = data;
  for (const k of path.split('.'))
    node = node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined;
  return node && typeof node === 'object' && 'value' in node ? (node as { value: unknown }) : null;
}

/** The document's own date: the B/L's issue date, the invoice's date. */
function dateOf(extracted: unknown): string | null {
  const d = (extracted ?? {}) as Record<string, { value?: unknown } | undefined>;
  for (const key of ['issueDate', 'invoiceDate', 'date']) {
    const v = d[key]?.value;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  }
  return null;
}

export function buildCheckView(
  rows: StoredCheckRow[],
  documents: ComparedDocument[],
  parties: { shipperId?: string | null; customerId?: string | null } = {},
): CheckView {
  const usable = rows.filter((r) => r.status !== 'dismissed' && r.field);
  const valuesOf = (r: StoredCheckRow): StoredValue[] =>
    Array.isArray(r.details.values) ? (r.details.values as StoredValue[]) : [];
  const shown = new Set(usable.flatMap((r) => valuesOf(r).map((v) => v.documentId)));
  const columns: DocColumn[] = documents
    .filter((d) => shown.has(d.id))
    .sort((a, b) => DOC_ORDER.indexOf(a.docType) - DOC_ORDER.indexOf(b.docType))
    .map((d) => ({
      id: d.id,
      label: documentLabel(d.docType, d.isDraft),
      short: SHORT[d.docType] ?? shortType(d.docType),
      prose: `${d.isDraft ? 'draft ' : ''}${PROSE[d.docType] ?? shortType(d.docType)}`,
      // The shipper reads as "shipper" (it is this shipment's own party); others by name.
      from:
        d.senderOrgId && d.senderOrgId === parties.shipperId
          ? 'shipper'
          : d.senderOrgId && d.senderOrgId === parties.customerId
            ? 'customer'
            : (d.senderName ?? d.fromName),
      received: d.createdAt,
      dated: dateOf(d.extracted),
    }));

  const fieldRows: FieldRow[] = usable
    .map((r) => {
      const field = r.field!;
      const values = valuesOf(r).filter((v) => v.documentId !== null);
      const suspect = typeof r.details.suspect === 'string' ? r.details.suspect : null;
      const state = stateOf(r);
      const cells = new Map<string, Cell>(
        values.map((v) => [
          v.documentId!,
          {
            text: cellText(field, v),
            quote: v.source?.quote ?? null,
            page: v.source?.page ?? null,
            odd: state === 'mismatch' && v.documentId === suspect,
          },
        ]),
      );
      return {
        id: r.id,
        field,
        label: FIELD_LABELS[field as CrossField] ?? field,
        state,
        chip: CHIP[state](r),
        cells,
        summary: summaryOf(field, values, columns),
        mono: MONO_FIELDS.has(field),
      };
    })
    .sort((a, b) => ORDER.indexOf(a.field) - ORDER.indexOf(b.field));

  const attention = fieldRows.filter((r) => r.state !== 'match');
  const mainMatches = fieldRows.filter((r) => r.state === 'match' && MAIN_FIELDS.includes(r.field));
  const otherMatches = fieldRows.filter((r) => r.state === 'match' && !MAIN_FIELDS.includes(r.field));
  const moreMatches = otherMatches.map((r) => {
    const label = r.label === 'Incoterm' ? 'Incoterm' : r.label.toLowerCase();
    // A short shared value reads well in brackets: "Incoterm (CFR)".
    const only = [...new Set([...r.cells.values()].map((c) => c.text))];
    return only.length === 1 && only[0]!.length <= 5 ? `${label} (${only[0]})` : label;
  });

  const compared = fieldRows.filter((r) => r.field !== 'shipment_reference');
  const open = fieldRows.filter((r) => r.state === 'mismatch');

  let fix: CheckView['fix'] = null;
  const firstOpen = usable.find((r) => open[0] && r.id === open[0].id);
  if (firstOpen) {
    const field = firstOpen.field!;
    const majority = firstOpen.details.majority;
    const suspectId = typeof firstOpen.details.suspect === 'string' ? firstOpen.details.suspect : null;
    const values = valuesOf(firstOpen);
    if (majority !== null && majority !== undefined) {
      const agreeing = values.filter(
        (v) =>
          v.documentId && v.documentId !== suspectId && JSON.stringify(v.value) === JSON.stringify(majority),
      );
      fix = {
        field: FIELD_LABELS[field as CrossField] ?? field,
        value: cellText(field, { ...values[0]!, value: majority }),
        // In column order, as people name them: "packing list and invoice".
        agreeing: columns.filter((c) => agreeing.some((v) => v.documentId === c.id)).map((c) => c.prose),
        suspect: columns.find((c) => c.id === suspectId) ?? null,
        swapped: firstOpen.details.digitsSwapped === true,
      };
    }
  }

  // The documents in the mismatch (the odd one first), each with its own lines in reading order and the
  // mismatching values marked; with nothing open, the first two documents.
  const inMismatch = columns.filter((c) => open.some((o) => o.cells.has(c.id)));
  const suspectFirst = [...inMismatch].sort(
    (x, y) => Number(y.id === fix?.suspect?.id) - Number(x.id === fix?.suspect?.id),
  );
  const previewed = (suspectFirst.length ? suspectFirst : columns).slice(0, 2);
  const byOrder = [...usable].sort((x, y) => ORDER.indexOf(x.field!) - ORDER.indexOf(y.field!));
  const previews = previewed.map((column) => {
    const lines = new Map<string, string[]>();
    for (const r of byOrder) {
      for (const v of valuesOf(r)) {
        const quote = v.source?.quote?.trim();
        if (v.documentId !== column.id || !quote) continue;
        const marks = lines.get(quote) ?? [];
        if (open.some((o) => o.id === r.id)) marks.push(...markFor(quote, v.value));
        lines.set(quote, marks);
      }
    }
    const all = [...lines].map(([text, marks]) => ({ text, marks }));
    // At most six lines, always keeping the marked ones.
    const marked = all.filter((l) => l.marks.length > 0);
    const rest = all.filter((l) => l.marks.length === 0).slice(0, Math.max(0, 6 - marked.length));
    const correctable: Correctable[] = byOrder.flatMap((r) =>
      valuesOf(r)
        .filter((v) => v.documentId === column.id && v.path && !Array.isArray(v.value) && v.value !== null)
        .map((v) => ({
          path: v.path!,
          label: FIELD_LABELS[r.field as CrossField] ?? r.field!,
          current: cellText(r.field!, v),
          numeric: typeof v.value === 'number',
        })),
    );
    return { column, lines: all.filter((l) => marked.includes(l) || rest.includes(l)), correctable };
  });

  const needsReview = documents
    .filter((d) => d.status === 'needs_review' && d.extracted)
    .map((d) => ({
      id: d.id,
      label: documentLabel(d.docType, d.isDraft),
      fields: unclearPaths(d.extracted).map((path) => {
        const value = fieldAt(d.extracted, path)?.value;
        return {
          path,
          label: pathLabel(path),
          current: typeof value === 'number' ? fmt(value) : String(value),
          numeric: typeof value === 'number',
        };
      }),
    }))
    .filter((d) => d.fields.length > 0);

  return {
    columns,
    needsReview,
    rows: [...attention, ...mainMatches],
    compared,
    moreMatches,
    fieldCount: compared.length,
    matchCount: compared.filter((r) => r.state === 'match').length,
    openMismatches: open,
    fix,
    previews: previews.filter((p) => p.lines.length > 0),
  };
}

/** The part of a quote that shows the value: "18,400.000 KGS" in "GROSS WEIGHT: 18,400.000 KGS". */
export function markFor(quote: string, value: unknown): string[] {
  if (typeof value === 'number') {
    for (const m of quote.matchAll(/(\d[\d,.]*)(\s*(?:KGS|KG|CBM)\b)?/gi)) {
      if (Math.abs(Number(m[1]!.replace(/,/g, '')) - value) < 0.01) return [m[0].trim()];
    }
    return [];
  }
  if (typeof value === 'string' && quote.toUpperCase().includes(value.toUpperCase())) {
    const at = quote.toUpperCase().indexOf(value.toUpperCase());
    return [quote.slice(at, at + value.length)];
  }
  return [];
}
