import { describe, expect, it } from 'vitest';
import { budgetState, mayRun, SpendCache } from './budget';

describe('budget guard (06 §12)', () => {
  it.each([
    [0, 150, 'ok'],
    [119.99, 150, 'ok'],
    [120, 150, 'warn'],
    [150, 150, 'hold_low'],
    [225, 150, 'hold_all'],
    [5000, null, 'ok'],
    [5, 0, 'ok'],
  ] as const)('%d of %s → %s', (spent, budget, state) => {
    expect(budgetState(spent, budget)).toBe(state);
  });

  it('holds low-priority work at 100 % and everything at the cap unless lifted', () => {
    expect(mayRun('warn', 'low')).toBe(true);
    expect(mayRun('hold_low', 'low')).toBe(false);
    expect(mayRun('hold_low', 'high')).toBe(true);
    expect(mayRun('hold_all', 'high')).toBe(false);
    expect(mayRun('hold_all', 'high', true)).toBe(true);
  });

  it('caches spend for a minute and adds new costs', async () => {
    const cache = new SpendCache();
    let loads = 0;
    const load = async () => {
      loads++;
      return 10;
    };
    expect(await cache.get('t', 0, load)).toBe(10);
    cache.add('t', 2.5);
    expect(await cache.get('t', 30_000, load)).toBe(12.5);
    expect(await cache.get('t', 61_000, load)).toBe(10);
    expect(loads).toBe(2);
  });
});
