import { describe, expect, it } from 'vitest';
import { CREW, CREW_ROLE_KEYS, isRoleInPackage, rolesInPackage } from './crew';

describe('crew catalogue', () => {
  it('has 13 roles keyed consistently', () => {
    expect(CREW_ROLE_KEYS).toHaveLength(13);
    for (const key of CREW_ROLE_KEYS) expect(CREW[key].key).toBe(key);
  });

  it('says every role assists a team and never replaces anyone', () => {
    for (const key of CREW_ROLE_KEYS) {
      expect(CREW[key].assists).toMatch(/^assists /);
      expect(`${CREW[key].assists} ${CREW[key].job}`.toLowerCase()).not.toContain('replace');
    }
  });

  it('uses one distinct icon per role', () => {
    const icons = CREW_ROLE_KEYS.map((key) => CREW[key].icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it.each([
    ['core', 5],
    ['growth', 9],
    ['full', 13],
  ] as const)('the %s package includes %i roles', (pkg, count) => {
    expect(rolesInPackage(pkg)).toHaveLength(count);
  });

  it('gates Full roles out of Growth and Growth roles out of Core', () => {
    expect(isRoleInPackage('tender_analyst', 'growth')).toBe(false);
    expect(isRoleInPackage('pricing_officer', 'core')).toBe(false);
    expect(isRoleInPackage('pricing_officer', 'growth')).toBe(true);
    expect(isRoleInPackage('chief_of_staff', 'core')).toBe(true);
  });
});
