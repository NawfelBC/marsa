import { describe, expect, it } from 'vitest';
import { auditFilter, csvCell, isOperatorAction } from './audit-filter';

describe('auditFilter', () => {
  it('keeps known values and drops unknown ones', () => {
    const f = auditFilter(
      {
        actor: 'operator',
        role: 'pricing_officer',
        action: 'operator.',
        from: '2026-10-27',
        to: '2026-10-27',
        q: ' Q-1194 ',
      },
      'tenant-1',
    );
    expect(f).toMatchObject({
      tenantId: 'tenant-1',
      actorType: 'operator',
      crewRoleKey: 'pricing_officer',
      action: 'operator.',
      text: 'Q-1194',
    });
    expect(f.to!.getTime() - f.from!.getTime()).toBe(86_400_000);
    expect(auditFilter({ actor: 'robot', role: 'toString', from: '27/10/2026' }, null)).toMatchObject({
      actorType: null,
      crewRoleKey: null,
      from: null,
    });
  });
});

describe('csvCell', () => {
  it.each([
    ['plain', '"plain"'],
    ['say "hi"', '"say ""hi"""'],
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['+971 50', `"'+971 50"`],
    ['-5', `"'-5"`],
    ['@SUM(A1)', `"'@SUM(A1)"`],
    [null, '""'],
    [42, '"42"'],
  ])('%s', (input, expected) => expect(csvCell(input)).toBe(expected));
});

describe('isOperatorAction', () => {
  it.each([
    [{ actorType: 'operator', action: 'settings.changed' }, true],
    [{ actorType: 'system', action: 'demo.seeded' }, true],
    [{ actorType: 'user', action: 'operator.impersonation_started' }, true],
    [{ actorType: 'crew', action: 'quote.drafted' }, false],
  ])('%j → %s', (row, expected) => expect(isOperatorAction(row)).toBe(expected));
});
