import { createHash } from 'node:crypto';

// Stable input hashing for fixture keys (06 §4): keys sorted, long-string whitespace normalised,
// volatile fields ignored, and dates written relative to the demo anchor (D21) so a reset on another
// day still finds the same recording.

const VOLATILE = new Set(['traceId', 'createdAt', 'updatedAt', 'receivedAt', 'id']);
const ISO_DATETIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

function anchorOffset(date: Date, anchor: Date, withTime: boolean): string {
  const days = Math.floor((date.getTime() - anchor.getTime()) / DAY);
  const label = days === 0 ? 'anchor' : `anchor${days > 0 ? '+' : ''}${days}d`;
  if (!withTime) return `{{${label}}}`;
  const minutes = Math.round(((date.getTime() - anchor.getTime()) % DAY) / 60_000);
  return `{{${label}${minutes ? ` ${minutes >= 0 ? '+' : ''}${minutes}m` : ''}}}`;
}

/** The input as hashed: anchor-relative dates, no volatile fields, normalised whitespace. */
export function normalizeForFixture(value: unknown, anchor: Date | null = null): unknown {
  if (value instanceof Date) return anchor ? anchorOffset(value, anchor, true) : value.toISOString();
  if (Array.isArray(value)) return value.map((v) => normalizeForFixture(v, anchor));
  if (typeof value === 'string') {
    if (anchor && ISO_DATETIME.test(value)) return anchorOffset(new Date(value), anchor, true);
    if (anchor && ISO_DATE.test(value)) return anchorOffset(new Date(`${value}T00:00:00Z`), anchor, false);
    return value.length > 80 ? value.replace(/\s+/g, ' ').trim() : value;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .filter((k) => !VOLATILE.has(k))
        .sort()
        .map((k) => [k, normalizeForFixture((value as Record<string, unknown>)[k], anchor)]),
    );
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForFixture(value));
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** sha256(promptKey@version | input | sorted file shas), the fixture key (06 §4). */
export function fixtureKey(args: {
  promptKey: string;
  promptVersion: number;
  input: unknown;
  fileShas?: string[];
  anchor?: Date | null;
}): string {
  const input = JSON.stringify(normalizeForFixture(args.input, args.anchor ?? null));
  return sha256(
    `${args.promptKey}@${args.promptVersion}|${input}|${[...(args.fileShas ?? [])].sort().join(',')}`,
  );
}
