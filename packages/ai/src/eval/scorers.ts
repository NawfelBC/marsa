// Eval scorers (06 §14): each compares an expected value with the model's, field by field. Pure.

import { fromModelBox, iou } from '@marsa/core/xray';

/** The usual detection bar: a located field counts when its box overlaps the true one by half. */
export const BOX_IOU_PASS = 0.5;

export type ScorerName =
  | 'exact'
  | 'normalizedId'
  | 'numeric'
  | 'fuzzyText'
  | 'setMatch'
  /** Drafts (10-testing §4.3): the text is in the expected language ("en" or "ar"). */
  | 'language'
  /** Drafts: every expected snippet appears in the text (references, documents, the ask). */
  | 'contains'
  /** Passes when the lists share at least one item (an answer cites a correct source). */
  | 'overlap'
  /** Expected `{ id: code }` against actual `[{ id, code }]`: passes at 95% of ids right (10-testing §4.3). */
  | 'mapping'
  /** A box [ymin, xmin, ymax, xmax] on the 0–1000 grid: passes at IoU ≥ 0.5 (null expects no box). */
  | 'box';

export interface FieldExpectation {
  value: unknown;
  scorer: ScorerName;
  /** Critical fields (numbers, references, parties) have the stricter threshold (10-testing §4.3). */
  critical?: boolean;
  /** numeric: absolute tolerance, or relative (0.005 = 0.5 %); the larger wins. */
  tolerance?: { absolute?: number; relative?: number };
}

export interface FieldScore {
  field: string;
  passed: boolean;
  /** 0–1 (setMatch: F1). */
  score: number;
  expected: unknown;
  actual: unknown;
  critical: boolean;
}

/** Uppercase, without spaces, dashes, dots or slashes (container, B/L, AWB, invoice numbers). */
export function normalizeId(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[\s\-./]/g, '');
}

const LEGAL_SUFFIXES =
  /\b(l\.?l\.?c|fze|fzco|fzc|ltd|limited|co|company|est|establishment|trading|inc|plc|gmbh|llp|pvt|private)\b\.?/g;

function tokens(value: unknown): Set<string> {
  return new Set(
    String(value ?? '')
      .toLowerCase()
      .replace(LEGAL_SUFFIXES, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
  );
}

/** Token-set ratio: shared tokens over the smaller set (1 when one name contains the other). */
export function tokenSetRatio(a: unknown, b: unknown): number {
  const x = tokens(a);
  const y = tokens(b);
  if (x.size === 0 && y.size === 0) return 1;
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / Math.min(x.size, y.size);
}

/** "ar" when most letters are Arabic, else "en" (the drafts' only two languages). */
export function detectLanguage(text: unknown): 'ar' | 'en' {
  const letters = String(text ?? '').match(/\p{L}/gu) ?? [];
  const arabic = letters.filter((l) => /\p{Script=Arabic}/u.test(l)).length;
  return letters.length > 0 && arabic / letters.length >= 0.5 ? 'ar' : 'en';
}

/** A draft's text: strings as they are, lists and objects (a narrative) joined. */
const textOf = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : Array.isArray(v)
      ? v.map(textOf).join(' ')
      : v && typeof v === 'object'
        ? Object.values(v).map(textOf).join(' ')
        : '';

const squash = (v: unknown) =>
  String(v ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

/** Precision, recall and F1 of two lists compared after id normalisation. */
export function setMatch(
  expected: unknown[],
  actual: unknown[],
): { precision: number; recall: number; f1: number } {
  const e = new Set(expected.map(normalizeId));
  const a = new Set(actual.map(normalizeId));
  if (e.size === 0 && a.size === 0) return { precision: 1, recall: 1, f1: 1 };
  let hit = 0;
  for (const v of a) if (e.has(v)) hit++;
  const precision = a.size === 0 ? 0 : hit / a.size;
  const recall = e.size === 0 ? 0 : hit / e.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

export function scoreField(field: string, expectation: FieldExpectation, actual: unknown): FieldScore {
  const critical = expectation.critical ?? false;
  const result = (passed: boolean, score = passed ? 1 : 0): FieldScore => ({
    field,
    passed,
    score,
    expected: expectation.value,
    actual,
    critical,
  });
  switch (expectation.scorer) {
    case 'exact':
      return result(JSON.stringify(expectation.value) === JSON.stringify(actual ?? null));
    case 'normalizedId':
      return result(
        expectation.value === null ? actual == null : normalizeId(expectation.value) === normalizeId(actual),
      );
    case 'numeric': {
      if (expectation.value === null || actual === null || actual === undefined) {
        return result(expectation.value === null && (actual === null || actual === undefined));
      }
      const e = Number(expectation.value);
      const a = Number(actual);
      if (!Number.isFinite(a)) return result(false);
      const tol = Math.max(
        expectation.tolerance?.absolute ?? 0.01,
        Math.abs(e) * (expectation.tolerance?.relative ?? 0.005),
      );
      return result(Math.abs(a - e) <= tol);
    }
    case 'fuzzyText': {
      const ratio = tokenSetRatio(expectation.value, actual);
      return result(ratio >= 0.9, ratio);
    }
    case 'language': {
      const text = textOf(actual);
      return result(text.trim() !== '' && detectLanguage(text) === expectation.value);
    }
    case 'contains': {
      const wanted = Array.isArray(expectation.value) ? expectation.value : [expectation.value];
      const text = squash(textOf(actual));
      const found = wanted.filter((w) => text.includes(squash(w))).length;
      return result(found === wanted.length, wanted.length ? found / wanted.length : 1);
    }
    case 'mapping': {
      const wanted = (expectation.value ?? {}) as Record<string, unknown>;
      const got = new Map(
        (Array.isArray(actual) ? actual : []).map((a) => {
          const item = a as { id?: unknown; code?: unknown };
          return [String(item.id), item.code ?? null] as const;
        }),
      );
      const ids = Object.keys(wanted);
      const right = ids.filter((id) => (got.get(id) ?? null) === (wanted[id] ?? null)).length;
      const score = ids.length ? right / ids.length : 1;
      return result(score >= 0.95, score);
    }
    case 'overlap': {
      const wanted = new Set((Array.isArray(expectation.value) ? expectation.value : []).map(normalizeId));
      const got = (Array.isArray(actual) ? actual : []).map(normalizeId);
      return result(wanted.size === 0 ? got.length === 0 : got.some((g) => wanted.has(g)));
    }
    case 'box': {
      if (expectation.value === null) return result(actual === null || actual === undefined);
      const e = Array.isArray(expectation.value) ? fromModelBox(expectation.value as number[]) : null;
      const a = Array.isArray(actual) ? fromModelBox(actual as number[]) : null;
      if (!e || !a) return result(false);
      const overlap = iou(e, a);
      return result(overlap >= BOX_IOU_PASS, overlap);
    }
    case 'setMatch': {
      const m = setMatch(
        Array.isArray(expectation.value) ? expectation.value : [],
        Array.isArray(actual) ? actual : [],
      );
      return result(m.f1 === 1, m.f1);
    }
  }
}

/** Accuracy per expected class and the confusion counts (expected → actual). */
export function confusion(pairs: Array<{ expected: string; actual: string | null }>) {
  const matrix = new Map<string, Map<string, number>>();
  for (const p of pairs) {
    const row = matrix.get(p.expected) ?? new Map<string, number>();
    const actual = p.actual ?? '(none)';
    row.set(actual, (row.get(actual) ?? 0) + 1);
    matrix.set(p.expected, row);
  }
  const perClass = [...matrix.entries()].map(([label, row]) => {
    const total = [...row.values()].reduce((s, n) => s + n, 0);
    return { label, total, correct: row.get(label) ?? 0, accuracy: (row.get(label) ?? 0) / total };
  });
  const correct = pairs.filter((p) => p.expected === p.actual).length;
  return {
    accuracy: pairs.length ? correct / pairs.length : 1,
    perClass: perClass.sort((a, b) => a.label.localeCompare(b.label)),
    matrix: Object.fromEntries([...matrix.entries()].map(([k, v]) => [k, Object.fromEntries(v)])),
  };
}
