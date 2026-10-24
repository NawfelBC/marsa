import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { acceptTraceId, isUlid, newTraceId, parseTraceRef, traceShortCode, ulidTime } from './trace';

describe('newTraceId', () => {
  it('produces a 26-character Crockford base32 ULID', () => {
    const id = newTraceId();
    expect(id).toHaveLength(26);
    expect(isUlid(id)).toBe(true);
    expect(id).not.toMatch(/[ILOU]/);
  });

  it('encodes the timestamp so ids sort by time', () => {
    const early = newTraceId(Date.UTC(2026, 9, 27, 5, 46));
    const late = newTraceId(Date.UTC(2026, 9, 27, 5, 47));
    expect(early < late).toBe(true);
    expect(ulidTime(early)).toBe(Date.UTC(2026, 9, 27, 5, 46));
  });

  it('is unique across many calls in the same millisecond', () => {
    const now = Date.now();
    const ids = new Set(Array.from({ length: 2000 }, () => newTraceId(now)));
    expect(ids.size).toBe(2000);
  });

  it('rejects timestamps outside the 48-bit range', () => {
    expect(() => newTraceId(-1)).toThrow(RangeError);
    expect(() => newTraceId(2 ** 48)).toThrow(RangeError);
  });

  it('round-trips any valid timestamp', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 2 ** 48 - 1 }), (ms) => ulidTime(newTraceId(ms)) === ms));
  });
});

describe('traceShortCode', () => {
  it('renders MR- plus the last 8 characters grouped 4-4', () => {
    expect(traceShortCode('01JBCDEFGHJKMNPQRS7K2Q9XH4')).toBe('MR-7K2Q-9XH4');
  });

  it('refuses a value that is not a ULID', () => {
    expect(() => traceShortCode('not-a-trace')).toThrow();
  });
});

describe('parseTraceRef', () => {
  it.each([
    ['01JBCDEFGHJKMNPQRS7K2Q9XH4', { kind: 'ulid', value: '01JBCDEFGHJKMNPQRS7K2Q9XH4' }],
    ['01jbcdefghjkmnpqrs7k2q9xh4', { kind: 'ulid', value: '01JBCDEFGHJKMNPQRS7K2Q9XH4' }],
    ['MR-7K2Q-9XH4', { kind: 'suffix', value: '7K2Q9XH4' }],
    ['mr-7k2q-9xh4', { kind: 'suffix', value: '7K2Q9XH4' }],
    ['  MR-7K2Q-9XH4 ', { kind: 'suffix', value: '7K2Q9XH4' }],
    ['MR7K2Q9XH4', { kind: 'suffix', value: '7K2Q9XH4' }],
  ])('parses %s', (input, expected) => {
    expect(parseTraceRef(input)).toEqual(expected);
  });

  it('rejects 26-character strings whose timestamp would overflow 48 bits', () => {
    expect(isUlid('81JBCDEFGHJKMNPQRS7K2Q9XH4')).toBe(false);
    expect(isUlid('7ZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(true);
  });

  it.each(['', 'RR-1234', 'MR-7K2Q', 'MR-7K2Q-9XHI', 'KCS-10318'])('returns null for %s', (input) => {
    expect(parseTraceRef(input)).toBeNull();
  });

  it('accepts the short code of any generated trace id', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 48 - 1 }), (ms) => {
        const id = newTraceId(ms);
        const ref = parseTraceRef(traceShortCode(id));
        return ref?.kind === 'suffix' && id.endsWith(ref.value);
      }),
    );
  });
});

describe('acceptTraceId', () => {
  it('keeps a valid ULID and replaces anything else', () => {
    expect(acceptTraceId('01JBCDEFGHJKMNPQRS7K2Q9XH4')).toBe('01JBCDEFGHJKMNPQRS7K2Q9XH4');
    for (const bad of [
      null,
      undefined,
      '',
      '<script>',
      '01jbcdefghjkmnpqrs7k2q9xh4',
      '81JBCDEFGHJKMNPQRS7K2Q9XH4',
    ]) {
      const id = acceptTraceId(bad);
      expect(isUlid(id)).toBe(true);
      expect(id).not.toBe(bad);
    }
  });
});
