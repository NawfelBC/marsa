import { describe, expect, it } from 'vitest';
import { CREW_ROLE_KEYS } from './crew';
import { CREW_PROMPTS, canSwitchMode } from './crew-modes';

// D9: clients go down or between Paused and Drafts only; Active needs the operator and the golden test.

describe('crew mode switch (D9)', () => {
  const base = { isDemo: false, goldenPassed: false } as const;
  it.each([
    ['off', 'draft_only', 'manager', true],
    ['draft_only', 'off', 'owner', true],
    ['normal', 'draft_only', 'manager', true],
    ['normal', 'off', 'owner', true],
    ['draft_only', 'normal', 'owner', false],
    ['off', 'normal', 'manager', false],
    ['off', 'draft_only', 'staff', false],
    ['draft_only', 'normal', 'operator', false],
  ] as const)('%s → %s by %s: %s', (from, to, actor, ok) =>
    expect(canSwitchMode({ ...base, from, to, actor }).ok).toBe(ok),
  );

  it('clients are told to ask their operator; the operator needs a passing golden test', () => {
    expect(canSwitchMode({ ...base, from: 'off', to: 'normal', actor: 'manager' })).toEqual({
      ok: false,
      reason: 'Ask your operator to activate.',
    });
    expect(
      canSwitchMode({ ...base, from: 'off', to: 'normal', actor: 'operator', goldenPassed: true }),
    ).toEqual({ ok: true });
  });

  it('demo companies are exempt from the test, and staff still cannot switch', () => {
    expect(canSwitchMode({ ...base, isDemo: true, from: 'off', to: 'normal', actor: 'owner' }).ok).toBe(true);
    expect(canSwitchMode({ ...base, isDemo: true, from: 'off', to: 'normal', actor: 'staff' }).ok).toBe(
      false,
    );
  });

  it('switching to the same mode is refused', () => {
    expect(canSwitchMode({ ...base, from: 'off', to: 'off', actor: 'operator' })).toEqual({
      ok: false,
      reason: 'Already paused.',
    });
  });

  it('every crew member has golden suites', () => {
    for (const role of CREW_ROLE_KEYS) expect(CREW_PROMPTS[role].length).toBeGreaterThan(0);
  });
});
