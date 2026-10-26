import { unclearPaths } from './crosscheck-sources';

// A document's extracted values as a person reads them in the document viewer (02 §2.6): one row per
// field, nested parts named after their parent ("Shipper · name"), with the model's confidence and the
// words it read the value from. Values below the review threshold are marked unclear (06 §8.3).

export interface ExtractedFieldRow {
  path: string;
  label: string;
  value: string;
  confidence: number | null;
  quote: string | null;
  unclear: boolean;
}

const LABELS: Record<string, string> = {
  blNumber: 'B/L number',
  awbNumber: 'AWB number',
  hsCode: 'HS code',
  trn: 'TRN',
  isDraft: 'Draft',
  grossWeightKg: 'Gross weight (kg)',
  netWeightKg: 'Net weight (kg)',
  volumeCbm: 'Volume (cbm)',
};

/** "portOfLoading" → "Port of loading". */
export function fieldLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A part of a field after its parent ("Shipper · postal code"); acronyms keep their capitals. */
const partLabel = (key: string) => {
  const label = fieldLabel(key);
  return /^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
};

const show = (value: unknown): string =>
  typeof value === 'boolean'
    ? value
      ? 'Yes'
      : 'No'
    : Array.isArray(value)
      ? value.join(', ')
      : String(value);

export function extractedFields(data: unknown): ExtractedFieldRow[] {
  const unclear = new Set(unclearPaths(data));
  const rows: ExtractedFieldRow[] = [];
  const walk = (node: unknown, path: string[], labels: string[]) => {
    if (node && typeof node === 'object' && !Array.isArray(node) && 'value' in node && 'confidence' in node) {
      const f = node as { value: unknown; confidence: unknown; source?: { quote?: unknown } };
      if (f.value === null || f.value === undefined || f.value === '') return;
      rows.push({
        path: path.join('.'),
        label: labels.join(' · '),
        value: show(f.value),
        confidence: typeof f.confidence === 'number' ? f.confidence : null,
        quote: typeof f.source?.quote === 'string' ? f.source.quote : null,
        unclear: unclear.has(path.join('.')),
      });
      return;
    }
    if (Array.isArray(node)) {
      const singular = (labels.at(-1) ?? 'Item').replace(/s$/, '');
      node.forEach((item, i) =>
        walk(item, [...path, String(i)], [...labels.slice(0, -1), `${singular} ${i + 1}`]),
      );
      return;
    }
    if (node && typeof node === 'object')
      for (const [k, v] of Object.entries(node))
        walk(v, [...path, k], [...labels, labels.length ? partLabel(k) : fieldLabel(k)]);
  };
  walk(data, [], []);
  return rows;
}
