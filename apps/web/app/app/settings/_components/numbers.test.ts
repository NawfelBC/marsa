import { describe, expect, it } from 'vitest';
import { numberOf } from './numbers';

describe('typed numbers in settings', () => {
  it.each([
    ['50000', 50_000],
    ['50,000', 50_000],
    ['1,250,000', 1_250_000],
    ['1,250.5', 1250.5],
    ['1,5', 1.5],
    ['0.5', 0.5],
    [' 72 ', 72],
    ['20 000', 20_000],
    ['', null],
    ['lots', null],
    ['1.2.3', null],
    ['5e3', null],
  ] as const)('%j → %j', (raw, n) => expect(numberOf(raw)).toBe(n));
});
