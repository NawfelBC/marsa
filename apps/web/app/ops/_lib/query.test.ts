import { describe, expect, it } from 'vitest';
import { numberParam, param, withParams } from './query';

describe('numberParam', () => {
  it.each([
    ['1', { integer: true }, 1],
    ['1.5', { integer: true }, null],
    ['99999999999', { integer: true }, null],
    ['1e20', {}, null],
    ['-3', {}, null],
    ['0.25', { max: 10 }, 0.25],
    ['abc', {}, null],
  ] as const)('%s %j → %s', (raw, options, expected) =>
    expect(numberParam({ v: raw }, 'v', options)).toBe(expected),
  );
});

describe('param and withParams', () => {
  it('trims, takes the first value and rebuilds links', () => {
    expect(param({ q: ['  a ', 'b'] }, 'q')).toBe('a');
    expect(param({ q: '   ' }, 'q')).toBeUndefined();
    expect(withParams('/ops/audit', { a: '1', cursor: 'x' }, { cursor: undefined, b: '2' })).toBe(
      '/ops/audit?a=1&b=2',
    );
  });
});
