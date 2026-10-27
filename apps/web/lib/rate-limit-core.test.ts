import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rate-limit-core';

const limit = { max: 3, windowMs: 1000 };

describe('rate limiter', () => {
  it('allows the limit per window per key, then says when to retry', () => {
    const r = new RateLimiter();
    expect([1, 2, 3].map(() => r.take('a', limit, 0).ok)).toEqual([true, true, true]);
    expect(r.take('a', limit, 400)).toEqual({ ok: false, retryAfterMs: 600 });
    expect(r.take('b', limit, 400).ok).toBe(true);
    expect(r.take('a', limit, 1000).ok).toBe(true);
  });

  it('never holds more than its key budget', () => {
    const r = new RateLimiter(4);
    for (let i = 0; i < 10; i++) r.take(`k${i}`, limit, 0);
    expect((r as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(4);
  });

  it('spent() looks without counting (sign-in checks it before verifying a password)', () => {
    const r = new RateLimiter();
    expect(r.spent('ip', limit, 0)).toBe(false);
    [1, 2].forEach(() => r.take('ip', limit, 0));
    expect(r.spent('ip', limit, 0)).toBe(false);
    r.take('ip', limit, 0);
    expect(r.spent('ip', limit, 10)).toBe(true);
    expect(r.spent('ip', limit, 10)).toBe(true);
    expect(r.spent('ip', limit, 1000)).toBe(false);
  });
});
