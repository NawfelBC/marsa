import { normalizeOrganizationName } from './names';
import { portKey } from './ports';
import type { Rules } from './rules';
import { DEFAULT_AI_THRESHOLDS, type AiThresholds } from './thresholds';

// The document cross-check (02 §3.2 step 7, 03 §3.2): every field compared across the documents of a
// shipment (and the shipment record), decided by code alone. A field shown on fewer than two sources
// gives no row. Values read with low confidence never produce a silent pass or a hard fail (06 §8.3).

export type CrossField =
  | 'shipper'
  | 'consignee'
  | 'notify_party'
  | 'containers'
  | 'packages'
  | 'gross_weight'
  | 'net_weight'
  | 'volume'
  | 'description'
  | 'hs_code'
  | 'country_of_origin'
  | 'invoice_reference'
  | 'port_of_loading'
  | 'port_of_discharge'
  | 'vessel'
  | 'bl_number'
  | 'incoterm'
  | 'currency'
  /** The document's own references point at another shipment (02 §3.2 edge case 5). */
  | 'shipment_reference';

export const FIELD_LABELS: Record<CrossField, string> = {
  shipper: 'Shipper',
  consignee: 'Consignee',
  notify_party: 'Notify party',
  containers: 'Container / seal',
  packages: 'Packages',
  gross_weight: 'Gross weight',
  net_weight: 'Net weight',
  volume: 'Volume',
  description: 'Description',
  hs_code: 'HS code',
  country_of_origin: 'Country of origin',
  invoice_reference: 'Invoice reference',
  port_of_loading: 'Port of loading',
  port_of_discharge: 'Port of discharge',
  vessel: 'Vessel',
  bl_number: 'B/L number',
  incoterm: 'Incoterm',
  currency: 'Currency',
  shipment_reference: 'Shipment',
};

export interface SourceValue {
  value: unknown;
  /** How the value is counted ("bundles" for packages), for display only. */
  unit?: string;
  /** Where in the extraction it was read ("totals.grossWeightKg"), so a person can correct it. */
  path?: string;
  /** Combined confidence (06 §8.2); a manual value or the shipment record is 1. */
  confidence: number;
  /** For evidence: where on the document it was read. */
  source?: { page: number | null; quote: string | null };
}

export interface CrossSource {
  /** The document id, or null for the shipment record. */
  documentId: string | null;
  docType: string;
  /** "Draft Bill of Lading", "Packing list", "Shipment record". */
  label: string;
  isDraft?: boolean;
  values: Partial<Record<CrossField, SourceValue>>;
}

export interface FieldResult {
  field: CrossField;
  result: 'pass' | 'warn' | 'fail';
  severity: 'info' | 'warn' | 'crit';
  /** Plain English: "Digits swapped on B/L", "Different consignee name", "Match". */
  message: string;
  values: Array<{
    documentId: string | null;
    docType: string;
    label: string;
    value: unknown;
    unit?: string;
    path?: string;
    source?: SourceValue['source'];
  }>;
  /** The document that disagrees with the others (2+ agree, one differs). */
  suspect: string | null;
  /** The value the other sources agree on, for the suggested fix. */
  majority: unknown;
  digitsSwapped: boolean;
  /** A value read with confidence between 0.60 and 0.85 took part: never a hard fail. */
  lowConfidence: boolean;
}

export type Tolerances = Rules['documents'];

const SHORT_TYPE: Record<string, string> = {
  bill_of_lading: 'B/L',
  sea_waybill: 'sea waybill',
  air_waybill: 'AWB',
  commercial_invoice: 'invoice',
  packing_list: 'packing list',
  certificate_of_origin: 'certificate of origin',
  arrival_notice: 'arrival notice',
  delivery_order: 'delivery order',
  booking_confirmation: 'booking',
  shipment: 'shipment record',
};
export const shortType = (docType: string) => SHORT_TYPE[docType] ?? docType.replace(/_/g, ' ');

// ---------- Similarity ----------

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

const ratio = (a: string, b: string) => (a || b ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 1);

/**
 * Token similarity (0–1): word order and repeated words do not matter. One name being the other plus
 * extra words ("Al Noor Trading" / "Al Noor General Trading") scores 0.9: close, but worth a look.
 */
export function similarity(a: string, b: string): number {
  const ta = [...new Set(a.split(/\s+/).filter(Boolean))].sort();
  const tb = [...new Set(b.split(/\s+/).filter(Boolean))].sort();
  const common = ta.filter((t) => tb.includes(t));
  const joined = (x: string[]) => x.join(' ');
  const rest = (x: string[]) => joined([...common, ...x.filter((t) => !common.includes(t))]);
  const score = Math.max(ratio(joined(ta), joined(tb)), ratio(rest(ta), rest(tb)));
  const subset = common.length > 0 && (common.length === ta.length || common.length === tb.length);
  return subset ? Math.max(score, 0.9) : score;
}

const normText = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
// Counts and package words say how goods are packed, not what they are ("42 BUNDLES WELDED STEEL PIPES").
const PACKING_WORDS = new Set(
  'bundle bundles bdl bdls pallet pallets plt carton cartons ctn ctns package packages pkg pkgs piece pieces pcs box boxes bag bags drum drums roll rolls crate crates case cases unit units of the and said to contain stc x'.split(
    ' ',
  ),
);
const goodsWords = (s: string) =>
  [...new Set(normText(s).split(' '))].filter((w) => w && !/^\d+$/.test(w) && !PACKING_WORDS.has(w));
const normId = (s: string) => s.toUpperCase().replace(/[\s\-./]/g, '');

// Package words in one form, so "CTNS" and "cartons" are one unit; "packages" says nothing about how the
// goods are packed and counts as no unit (B156).
const PACKAGE_UNITS: Record<string, string> = {
  plt: 'pallet',
  plts: 'pallet',
  pallet: 'pallet',
  pallets: 'pallet',
  skid: 'pallet',
  skids: 'pallet',
  ctn: 'carton',
  ctns: 'carton',
  carton: 'carton',
  cartons: 'carton',
  box: 'carton',
  boxes: 'carton',
  bdl: 'bundle',
  bdls: 'bundle',
  bundle: 'bundle',
  bundles: 'bundle',
  pc: 'piece',
  pcs: 'piece',
  piece: 'piece',
  pieces: 'piece',
  bag: 'bag',
  bags: 'bag',
  drum: 'drum',
  drums: 'drum',
  roll: 'roll',
  rolls: 'roll',
  crate: 'crate',
  crates: 'crate',
  case: 'case',
  cases: 'case',
  pkg: '',
  pkgs: '',
  package: '',
  packages: '',
  unit: '',
  units: '',
};
const packageUnit = (u: string | undefined): string | null => {
  if (!u) return null;
  const word = normText(u);
  const known = PACKAGE_UNITS[word];
  return known === undefined ? word || null : known || null;
};
const digitsOf = (n: number) => String(Math.round(n)).split('').sort().join('');

// ---------- Comparison per field ----------

const numeric = (tolerance: (a: number, b: number) => number) => (a: unknown, b: unknown) =>
  Math.abs(Number(a) - Number(b)) <= tolerance(Number(a), Number(b));

type Verdict = 'match' | 'warn' | 'differ';

function comparators(
  t: Tolerances,
): Record<CrossField, (a: unknown, b: unknown, unitA?: string, unitB?: string) => Verdict> {
  const names = (a: unknown, b: unknown) => {
    // An Arabic name against a Latin one cannot be compared letter by letter: a person checks it.
    if (ARABIC.test(String(a)) !== ARABIC.test(String(b))) return 'warn';
    const s = similarity(normalizeOrganizationName(String(a)), normalizeOrganizationName(String(b)));
    return s >= t.nameMatch.matchAt ? 'match' : s >= t.nameMatch.warnAt ? 'warn' : 'differ';
  };
  const exact = (f: (v: unknown) => string) => (a: unknown, b: unknown) =>
    f(a) === f(b) ? 'match' : 'differ';
  const weight = numeric((a, b) =>
    Math.max((t.weightTolerance.percent / 100) * Math.max(a, b), t.weightTolerance.absoluteKg),
  );
  const volume = numeric((a, b) =>
    Math.max((t.volumeTolerance.percent / 100) * Math.max(a, b), t.volumeTolerance.absoluteCbm),
  );
  const warnOnly = (f: (v: unknown) => string) => (a: unknown, b: unknown) =>
    f(a) === f(b) ? 'match' : 'warn';
  return {
    shipper: names,
    consignee: names,
    notify_party: names,
    containers: exact((v) => containerKey(v)),
    // "3 PLT" and "120 CTNS" count the same goods two ways: exact only in the same unit (or without one).
    packages: (a, b, unitA, unitB) => {
      if (Math.round(Number(a)) === Math.round(Number(b))) return 'match';
      const x = packageUnit(unitA);
      const y = packageUnit(unitB);
      // Different units, or exact counts switched off (rules.documents.pieceCountExact): worth a look, not a fail.
      return (x !== null && y !== null && x !== y) || !t.pieceCountExact ? 'warn' : 'differ';
    },
    gross_weight: (a, b) => (weight(a, b) ? 'match' : 'differ'),
    net_weight: (a, b) => (weight(a, b) ? 'match' : 'differ'),
    volume: (a, b) => (volume(a, b) ? 'match' : 'differ'),
    // Description: containment or similarity ≥ 0.8 is a match, otherwise warn, never fail (03 §3.2).
    description: (a, b) => {
      const x = goodsWords(String(a));
      const y = goodsWords(String(b));
      const within = (p: string[], q: string[]) => p.length > 0 && p.every((w) => q.includes(w));
      return within(x, y) || within(y, x) || similarity(x.join(' '), y.join(' ')) >= 0.8 ? 'match' : 'warn';
    },
    hs_code: exact((v) => hsKey(v)),
    country_of_origin: exact((v) => normId(String(v))),
    invoice_reference: exact((v) => normId(String(v))),
    port_of_loading: exact((v) => String(portKey(String(v)))),
    port_of_discharge: exact((v) => String(portKey(String(v)))),
    // The voyage is often printed with the vessel ("MSC TESSA 446E"): the name alone decides.
    vessel: (a, b) => {
      const x = normText(String(a));
      const y = normText(String(b));
      return x.startsWith(y) || y.startsWith(x) ? 'match' : 'warn';
    },
    bl_number: exact((v) => normId(String(v))),
    incoterm: exact((v) => normId(String(v)).slice(0, 3)),
    currency: warnOnly((v) => normId(String(v))),
    shipment_reference: exact((v) => String(v)),
  };
}

/** Containers and seals as one comparable set: "MSKU4821930/0094412". Seals count only where shown. */
function containerKey(v: unknown): string {
  const list = Array.isArray(v) ? v : [v];
  return list
    .map((c) => {
      const o = (c && typeof c === 'object' ? c : { number: c }) as { number?: unknown };
      return normId(String(o.number ?? ''));
    })
    .filter(Boolean)
    .sort()
    .join(',');
}

const hsKey = (v: unknown) =>
  (Array.isArray(v) ? v : [v])
    .map((h) => String(h).replace(/\D/g, '').slice(0, 6))
    .filter((h) => h.length >= 6)
    .sort()
    .filter((h, i, a) => a.indexOf(h) === i)
    .join(',');

const ARABIC = /[\u0600-\u06FF]/;
const NAME_FIELDS: CrossField[] = ['shipper', 'consignee', 'notify_party'];
const NUMERIC_FIELDS: CrossField[] = ['gross_weight', 'net_weight', 'volume', 'packages'];

function display(field: CrossField, v: unknown): string {
  if (field === 'gross_weight' || field === 'net_weight')
    return `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
  if (field === 'volume') return `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 })} cbm`;
  if (field === 'containers') return containerKey(v);
  return String(v);
}

/** Every field shown on two or more sources, compared (02 §3.2 step 7). */
export function crossCheck(
  sources: CrossSource[],
  tolerances: Tolerances,
  thresholds: AiThresholds = DEFAULT_AI_THRESHOLDS,
): FieldResult[] {
  const compare = comparators(tolerances);
  const results: FieldResult[] = [];
  for (const field of Object.keys(FIELD_LABELS) as CrossField[]) {
    const present = sources
      .map((s) => ({ s, v: s.values[field] }))
      .filter((x): x is { s: CrossSource; v: SourceValue } => {
        const v = x.v?.value;
        return v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);
      })
      // Below 0.60 a value is not used (the document goes to needs review instead).
      .filter((x) => x.v.confidence >= thresholds.review);
    if (present.length < 2) continue;

    // Group sources by agreement: a value joins a group only when it agrees with every member, so the
    // result does not depend on the order the documents arrive in.
    let warnPair = false;
    const group = (list: typeof present) => {
      const out: Array<typeof present> = [];
      for (const p of list) {
        const found = out.find((g) =>
          g.every((m) => {
            const verdict = compare[field](m.v.value, p.v.value, m.v.unit, p.v.unit);
            if (verdict === 'warn') warnPair = true;
            return verdict !== 'differ';
          }),
        );
        if (found) found.push(p);
        else out.push([p]);
      }
      return out;
    };
    const groups = group(present);
    // 06 §8.3: a value read below the accepted threshold softens only the disagreement it takes part in.
    // When the clearly read values alone still disagree, it stays a hard mismatch.
    const clear = present.filter((p) => p.v.confidence >= thresholds.accepted);
    const lowConfidence =
      present.some((p) => p.v.confidence < thresholds.accepted) &&
      groups.length > 1 &&
      group(clear).length < 2;
    const values = present.map((p) => ({
      documentId: p.s.documentId,
      docType: p.s.docType,
      label: p.s.label,
      value: p.v.value,
      ...(p.v.unit ? { unit: p.v.unit } : {}),
      ...(p.v.path ? { path: p.v.path } : {}),
      ...(p.v.source ? { source: p.v.source } : {}),
    }));

    if (groups.length === 1) {
      const warn = warnPair;
      results.push({
        field,
        result: warn ? 'warn' : 'pass',
        severity: warn ? 'warn' : 'info',
        message: !warn
          ? 'Match'
          : NAME_FIELDS.includes(field) &&
              present.some((p) => ARABIC.test(String(p.v.value))) &&
              present.some((p) => !ARABIC.test(String(p.v.value)))
            ? `${FIELD_LABELS[field]} is in Arabic on one document — please verify`
            : field === 'packages'
              ? `Packages counted in different units: ${present.map((p) => `${String(p.v.value)} ${p.v.unit!}`).join(', ')}`
              : `${FIELD_LABELS[field]} differs slightly`,
        values,
        suspect: null,
        majority: present[0]!.v.value,
        digitsSwapped: false,
        lowConfidence,
      });
      continue;
    }

    // The odd one out: the largest group agrees; a single dissenting document is the suspect.
    const sorted = [...groups].sort((a, b) => b.length - a.length);
    const majorityGroup = sorted[0]!.length > sorted[1]!.length ? sorted[0]! : null;
    const odd = majorityGroup && groups.length === 2 ? sorted[1]! : null;
    const suspectSource = odd && odd.length === 1 && odd[0]!.s.documentId ? odd[0]!.s : null;
    const majority = majorityGroup ? majorityGroup[0]!.v.value : null;
    const swapped =
      NUMERIC_FIELDS.includes(field) &&
      groups.length === 2 &&
      digitsOf(Number(groups[0]![0]!.v.value)) === digitsOf(Number(groups[1]![0]!.v.value));
    const softField = field === 'description' || field === 'vessel' || field === 'currency';
    // The documents agree and only the shipment record differs: the record is out of date, not the
    // documents. A warning for a person; nobody outside is asked to correct anything.
    const recordOnly =
      groups.length === 2 &&
      sorted[1]!.every((x) => x.s.documentId === null) &&
      sorted[0]!.every((x) => x.s.documentId !== null);
    const result: FieldResult['result'] = softField || lowConfidence || recordOnly ? 'warn' : 'fail';
    results.push({
      field,
      result,
      severity: result === 'fail' ? 'crit' : 'warn',
      message: recordOnly
        ? `${FIELD_LABELS[field]}: the documents say ${display(field, sorted[0]![0]!.v.value)}; the shipment record says ${display(field, sorted[1]![0]!.v.value)}`
        : message(field, groups, suspectSource, swapped, lowConfidence),
      values,
      suspect: suspectSource?.documentId ?? null,
      majority,
      digitsSwapped: swapped,
      lowConfidence,
    });
  }
  return results;
}

function message(
  field: CrossField,
  groups: Array<Array<{ s: CrossSource; v: SourceValue }>>,
  suspect: CrossSource | null,
  swapped: boolean,
  lowConfidence: boolean,
): string {
  if (lowConfidence) return `Couldn't read ${FIELD_LABELS[field].toLowerCase()} clearly — please verify`;
  if (swapped && suspect) return `Digits swapped on ${shortType(suspect.docType)}`;
  if (swapped) return 'Digits swapped';
  if (NAME_FIELDS.includes(field)) return `Different ${FIELD_LABELS[field].toLowerCase()} name`;
  const parts = groups.map(
    (g) => `${display(field, g[0]!.v.value)} on the ${g.map((x) => shortType(x.s.docType)).join(' and ')}`,
  );
  return `${FIELD_LABELS[field]}: ${parts.join('; ')}`;
}

/**
 * A document whose own references (B/L number, containers, AWB) match none of the shipment's and all
 * point at one other shipment (02 §3.2 edge case 5): a fail that suggests relinking it.
 */
export function wrongShipment(input: {
  document: { documentId: string; docType: string; label: string };
  /** The document's normalised references. */
  refs: string[];
  shipmentRefs: string[];
  /** Other shipments carrying each reference. */
  others: Map<string, Array<{ id: string; ref: string }>>;
}): FieldResult | null {
  if (input.refs.length === 0 || input.refs.some((r) => input.shipmentRefs.includes(r))) return null;
  const candidates = new Map<string, string>();
  for (const r of input.refs) for (const o of input.others.get(r) ?? []) candidates.set(o.id, o.ref);
  if (candidates.size !== 1) return null;
  const [id, ref] = [...candidates][0]!;
  return {
    field: 'shipment_reference',
    result: 'fail',
    severity: 'crit',
    message: `This document seems to belong to ${ref}`,
    values: [{ ...input.document, value: input.refs.join(', ') }],
    suspect: input.document.documentId,
    majority: { shipmentId: id, ref },
    digitsSwapped: false,
    lowConfidence: false,
  };
}

/** Invoice arithmetic (03 §3.2): lines plus freight and insurance equal the total, within 0.01. */
export function invoiceArithmetic(input: {
  lines: number[];
  freight: number | null;
  insurance: number | null;
  total: number | null;
}): { ok: boolean; computed: number; difference: number } | null {
  if (input.total === null || input.lines.length === 0) return null;
  const computed =
    Math.round(
      (input.lines.reduce((s, n) => s + n, 0) + (input.freight ?? 0) + (input.insurance ?? 0)) * 100,
    ) / 100;
  const difference = Math.round((input.total - computed) * 100) / 100;
  return { ok: Math.abs(difference) <= 0.01, computed, difference };
}
