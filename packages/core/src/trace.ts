// Trace identifiers (07-observability §1). Pure: no IO, works in Node, the browser and edge runtimes.

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// The first character carries the top 3 bits of the 48-bit timestamp, so it is at most 7.
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const MAX_TIME = 2 ** 48 - 1;

export type TraceId = string;

export function isUlid(value: string): boolean {
  return ULID_RE.test(value);
}

/** A new ULID: 48-bit millisecond timestamp + 80 random bits, Crockford base32. */
export function newTraceId(nowMs: number = Date.now()): TraceId {
  if (!Number.isInteger(nowMs) || nowMs < 0 || nowMs > MAX_TIME) {
    throw new RangeError(`ULID timestamp out of range: ${nowMs}`);
  }
  let time = '';
  let t = nowMs;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let random = '';
  for (let i = 0; i < 16; i++) random += CROCKFORD[bytes[i]! % 32];
  return time + random;
}

/** The millisecond timestamp encoded in a ULID. */
export function ulidTime(id: TraceId): number {
  let ms = 0;
  for (const char of id.slice(0, 10)) ms = ms * 32 + CROCKFORD.indexOf(char);
  return ms;
}

/** Human-friendly reference shown to clients: `MR-` + last 8 characters, grouped 4-4. */
export function traceShortCode(id: TraceId): string {
  if (!isUlid(id)) throw new Error('traceShortCode expects a ULID');
  const tail = id.slice(-8);
  return `MR-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

export type TraceRef = { kind: 'ulid'; value: TraceId } | { kind: 'suffix'; value: string };

/** Parses a full ULID or a short code (`MR-XXXX-XXXX`, case and dashes optional). */
export function parseTraceRef(input: string): TraceRef | null {
  const value = input.trim().toUpperCase();
  if (isUlid(value)) return { kind: 'ulid', value };
  const match = /^MR-?([0-9A-HJKMNP-TV-Z]{4})-?([0-9A-HJKMNP-TV-Z]{4})$/.exec(value);
  if (match) return { kind: 'suffix', value: `${match[1]}${match[2]}` };
  return null;
}

/** The incoming trace id when it is a valid ULID (from our own client code), otherwise a new one. */
export function acceptTraceId(incoming: string | null | undefined, nowMs?: number): TraceId {
  return incoming && isUlid(incoming) ? incoming : newTraceId(nowMs);
}
