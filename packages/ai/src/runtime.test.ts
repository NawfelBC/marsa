import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRecordingsDir, paidTierRequired } from './runtime';

describe('findRecordingsDir', () => {
  const root = join(import.meta.dirname, '..', '..', '..');
  it('finds the recordings from any directory inside the workspace', () => {
    expect(findRecordingsDir(join(root, 'apps', 'web'))).toBe(
      join(root, 'packages', 'fixtures', 'recordings'),
    );
    expect(findRecordingsDir(root)).toBe(join(root, 'packages', 'fixtures', 'recordings'));
  });

  it('gives up outside a workspace', () => expect(findRecordingsDir('/')).toBeUndefined());
});

describe('paidTierRequired', () => {
  it.each([
    ['production', false, true],
    ['demo', false, true],
    ['production', true, false],
    ['demo', true, false],
    ['development', false, false],
    ['test', false, false],
  ] as const)('APP_ENV=%s, confirmed=%s → %s', (APP_ENV, GEMINI_PAID_TIER_CONFIRMED, expected) =>
    expect(paidTierRequired({ APP_ENV, GEMINI_PAID_TIER_CONFIRMED })).toBe(expected),
  );
});

describe('paidTierRequired with the /ops switch', () => {
  it.each([
    ['production', false, true, false],
    ['production', true, false, true],
    ['demo', false, null, true],
    ['demo', true, null, false],
    ['development', false, false, false],
  ] as const)('APP_ENV=%s, env=%s, ops=%s → %s', (APP_ENV, GEMINI_PAID_TIER_CONFIRMED, ops, expected) =>
    expect(paidTierRequired({ APP_ENV, GEMINI_PAID_TIER_CONFIRMED }, ops)).toBe(expected),
  );
});
