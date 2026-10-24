import { describe, expect, it } from 'vitest';
import { devToolsEnabled } from './dev-tools';

describe('devToolsEnabled', () => {
  it.each([
    ['development', true],
    ['test', true],
    ['demo', false],
    ['production', false],
  ] as const)('%s → %s', (appEnv, expected) => {
    expect(devToolsEnabled(appEnv)).toBe(expected);
  });
});
