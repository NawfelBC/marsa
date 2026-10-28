import { describe, expect, it } from 'vitest';
import { fixedClock, systemClock } from './clock';
import { DATA_LOCATION_STATEMENT } from './copy';
import { err, ok } from './result';

describe('clock', () => {
  it('freezes and advances time', () => {
    const clock = fixedClock('2026-10-27T05:46:00Z');
    expect(clock.now().toISOString()).toBe('2026-10-27T05:46:00.000Z');
    clock.advanceMs(60_000);
    expect(clock.now().toISOString()).toBe('2026-10-27T05:47:00.000Z');
    clock.set('2026-10-28T00:00:00Z');
    expect(clock.now().toISOString()).toBe('2026-10-28T00:00:00.000Z');
  });

  it('returns copies so callers cannot mutate the clock', () => {
    const clock = fixedClock('2026-10-27T05:46:00Z');
    clock.now().setFullYear(2000);
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });

  it('system clock returns the current time', () => {
    expect(Math.abs(systemClock.now().getTime() - Date.now())).toBeLessThan(1000);
  });
});

describe('copy', () => {
  it('keeps the data location statement exactly as decided (D29)', () => {
    expect(DATA_LOCATION_STATEMENT).toBe(
      "Your data is stored in the UAE. We use paid AI services that don't train on your data.",
    );
  });
});

describe('result', () => {
  it('builds ok and error results', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('nope')).toEqual({ ok: false, error: 'nope' });
  });
});
