import { z } from 'zod';

// Document X-ray (FEATURES-WOW §3): where on its page each field the crew read sits. Boxes are normalised
// 0–1 with the origin top-left: [x0, y0, x1, y1]. A box comes from the PDF's own text layer (exact) or,
// for a scanned page, from the model; a field without a box shows "location not found".

export const FieldBoxSchema = z.object({
  page: z.number().int().min(1),
  box: z.tuple([
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
    z.number().min(0).max(1),
  ]),
  source: z.enum(['text_layer', 'model']),
  confidence: z.number().min(0).max(1),
});
export type FieldBox = z.infer<typeof FieldBoxSchema>;

/** Field locations stored with a document, keyed by the evidence quote they locate. */
export const FieldLocationsSchema = z.record(z.string(), FieldBoxSchema);
export type FieldLocations = z.infer<typeof FieldLocationsSchema>;

/** A model box below this confidence is shown as "location not found" rather than in the wrong place. */
export const MIN_BOX_CONFIDENCE = 0.6;

/** Intersection over union of two boxes (0 when they do not overlap). */
export function iou(a: FieldBox['box'], b: FieldBox['box']): number {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const area = (r: FieldBox['box']) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * A model's box as Gemini writes it, [ymin, xmin, ymax, xmax] on a 0–1000 grid, as [x0, y0, x1, y1] 0–1.
 * Null when it is not a box (inverted, empty, out of range).
 */
export function fromModelBox(b: readonly number[]): FieldBox['box'] | null {
  if (b.length !== 4 || b.some((v) => !Number.isFinite(v) || v < 0 || v > 1000)) return null;
  const [ymin, xmin, ymax, xmax] = b as [number, number, number, number];
  if (xmax <= xmin || ymax <= ymin) return null;
  return [xmin / 1000, ymin / 1000, xmax / 1000, ymax / 1000];
}

/** A rotated page's box back on the upright page (the viewer shows pages upright). */
export function rotateBox(box: FieldBox['box'], rotation: 0 | 90 | 180 | 270): FieldBox['box'] {
  const [x0, y0, x1, y1] = box;
  if (rotation === 90) return [1 - y1, x0, 1 - y0, x1];
  if (rotation === 180) return [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  if (rotation === 270) return [y0, 1 - x1, y1, 1 - x0];
  return box;
}

export interface EvidenceQuote {
  quote: string;
  /** The file page the quote was read from, when the extraction said. */
  page: number | null;
}

/** Every distinct evidence quote of an extraction (fields are `{ value, confidence, source: { page, quote } }`). */
export function evidenceQuotes(extracted: unknown): EvidenceQuote[] {
  const out = new Map<string, EvidenceQuote>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if ('value' in o && 'confidence' in o) {
      const src = o.source as { quote?: unknown; page?: unknown } | null | undefined;
      const quote = typeof src?.quote === 'string' ? src.quote.trim() : '';
      if (o.value !== null && quote && !out.has(quote)) {
        const page =
          typeof src?.page === 'number' && Number.isInteger(src.page) && src.page >= 1 ? src.page : null;
        out.set(quote, { quote, page });
      }
      return;
    }
    Object.values(o).forEach(walk);
  };
  walk(extracted);
  return [...out.values()];
}

/** The two digits swapped between two readings ("18,400" and "18,040" → ["0", "4"]), or null. */
export function swappedDigits(a: string, b: string): [string, string] | null {
  const x = a.replace(/\D/g, '');
  const y = b.replace(/\D/g, '');
  if (x.length !== y.length) return null;
  const diff = [...x].flatMap((c, i) => (c === y[i] ? [] : [i]));
  if (diff.length !== 2) return null;
  const [i, j] = diff as [number, number];
  if (x[i] !== y[j] || x[j] !== y[i]) return null;
  return [x[i]!, x[j]!].sort() as [string, string];
}

/** "18,400 ≠ 18,040": the two readings, without a unit they share. */
export function mismatchText(a: string, b: string): string {
  const unit = (s: string) => /\s([A-Za-z]{1,4})$/.exec(s)?.[1] ?? null;
  const shared = unit(a) !== null && unit(a) === unit(b);
  const bare = (s: string) => (shared ? s.replace(/\s[A-Za-z]{1,4}$/, '') : s);
  return `${bare(a)} ≠ ${bare(b)}`;
}
