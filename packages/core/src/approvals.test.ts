import { describe, expect, it } from 'vitest';
import { approvalRecipients, canDecide, requiredRoleFor } from './approvals';
import {
  canEditSettings,
  canManageTeam,
  canRecordQuoteOutcome,
  canWorkTenders,
  canUseOperatorConsole,
  hasAtLeast,
  seesFinancials,
} from './roles';
import { DEFAULT_RULES, parseRules } from './rules';

const rules = DEFAULT_RULES;

describe('requiredRoleFor', () => {
  it.each([
    ['send_quote', 581_600, false, 'staff'],
    ['send_quote', 5_000_000, false, 'staff'], // exactly the limit is allowed
    ['send_quote', 5_000_001, false, 'manager'],
    ['send_quote', 20_000_000, false, 'manager'],
    ['send_quote', 20_000_001, false, 'owner'],
    ['send_quote', 581_600, true, 'manager'], // below the margin floor
    ['post_supplier_invoice', 2_000_000, false, 'staff'],
    ['post_supplier_invoice', 2_000_001, false, 'manager'],
    ['post_supplier_invoice', 10_000_001, false, 'owner'],
    ['bill_unbilled_cost', 60_000, false, 'staff'],
    ['bill_unbilled_cost', 500_001, false, 'manager'],
    ['send_quote', null, false, 'owner'], // amount unknown: the highest level
    ['post_supplier_invoice', null, false, 'owner'],
    ['import_rate_sheet', null, false, 'manager'], // B281: prices go live for every later quote
    ['submit_tender', null, false, 'manager'],
    ['send_chase', null, false, 'staff'],
    ['resolve_mismatch', null, false, 'staff'],
  ] as const)('%s of %s (below floor %s) needs %s', (kind, amountMinor, belowMarginFloor, expected) => {
    expect(requiredRoleFor({ kind, amountMinor, belowMarginFloor }, rules)).toBe(expected);
  });

  it('respects belowMinimumMarginRequires = owner and keeps the larger requirement', () => {
    const strict = parseRules({ approvals: { belowMinimumMarginRequires: 'owner' } });
    if (!strict.ok) throw new Error('invalid');
    expect(
      requiredRoleFor({ kind: 'send_quote', amountMinor: 100, belowMarginFloor: true }, strict.rules),
    ).toBe('owner');
    expect(
      requiredRoleFor({ kind: 'send_quote', amountMinor: 30_000_000, belowMarginFloor: true }, rules),
    ).toBe('owner');
  });
});

describe('canDecide', () => {
  it('lets each role approve up to its limit, inclusive', () => {
    const staff = { role: 'staff', approvalLimitMinor: null } as const;
    const manager = { role: 'manager', approvalLimitMinor: null } as const;
    const owner = { role: 'owner', approvalLimitMinor: null } as const;
    const quote = (amountMinor: number) => ({ kind: 'send_quote' as const, amountMinor });
    expect(canDecide(staff, quote(5_000_000), rules)).toEqual({ allowed: true });
    expect(canDecide(staff, quote(5_000_001), rules)).toMatchObject({ allowed: false, needs: 'manager' });
    expect(canDecide(manager, quote(20_000_000), rules)).toEqual({ allowed: true });
    expect(canDecide(manager, quote(20_000_001), rules)).toMatchObject({ allowed: false, needs: 'owner' });
    expect(canDecide(owner, quote(999_999_999), rules)).toEqual({ allowed: true });
  });

  it('a staff member cannot approve a below-floor quote, a manager can (E2E "Approval limits")', () => {
    const below = { kind: 'send_quote' as const, amountMinor: 581_600, belowMarginFloor: true };
    expect(canDecide({ role: 'staff', approvalLimitMinor: null }, below, rules)).toMatchObject({
      allowed: false,
      needs: 'manager',
    });
    expect(canDecide({ role: 'manager', approvalLimitMinor: null }, below, rules)).toEqual({ allowed: true });
  });

  it('a personal limit overrides the role amount limit but not the margin rule', () => {
    const staff = { role: 'staff', approvalLimitMinor: 8_000_000 } as const;
    expect(canDecide(staff, { kind: 'send_quote', amountMinor: 8_000_000 }, rules)).toEqual({
      allowed: true,
    });
    expect(canDecide(staff, { kind: 'send_quote', amountMinor: 8_000_001 }, rules)).toMatchObject({
      allowed: false,
    });
    expect(
      canDecide(staff, { kind: 'send_quote', amountMinor: 100, belowMarginFloor: true }, rules),
    ).toMatchObject({
      allowed: false,
      needs: 'manager',
    });
    const cautiousManager = { role: 'manager', approvalLimitMinor: 1_000_000 } as const;
    expect(
      canDecide(cautiousManager, { kind: 'post_supplier_invoice', amountMinor: 1_500_000 }, rules),
    ).toMatchObject({ allowed: false });
  });

  it('operators never approve directly', () => {
    expect(
      canDecide(
        { role: 'operator', approvalLimitMinor: null },
        { kind: 'send_chase', amountMinor: null },
        rules,
      ),
    ).toMatchObject({
      allowed: false,
      needs: 'operator_confirmation',
    });
  });

  it('tenders need a manager', () => {
    expect(
      canDecide(
        { role: 'staff', approvalLimitMinor: 99_999_999 },
        { kind: 'submit_tender', amountMinor: null },
        rules,
      ),
    ).toMatchObject({
      allowed: false,
      needs: 'manager',
    });
  });
});

describe('roles', () => {
  it('ranks client roles and excludes operators', () => {
    expect(hasAtLeast('owner', 'manager')).toBe(true);
    expect(hasAtLeast('staff', 'manager')).toBe(false);
    expect(hasAtLeast('operator', 'staff')).toBe(false);
  });

  it('team management is owner-only; staff cannot edit settings; ops is operator-only', () => {
    expect(canManageTeam({ role: 'owner', department: 'management' })).toBe(true);
    expect(canManageTeam({ role: 'manager', department: 'operations' })).toBe(false);
    expect(canEditSettings({ role: 'staff', department: 'sales' }, 'sales')).toBe(false);
    expect(canEditSettings({ role: 'manager', department: 'finance' }, 'finance')).toBe(true);
    expect(canEditSettings({ role: 'manager', department: 'finance' }, 'sales')).toBe(false);
    expect(canEditSettings({ role: 'manager', department: 'finance' }, 'all')).toBe(false);
    expect(canEditSettings({ role: 'owner', department: null }, 'all')).toBe(true);
    expect(canUseOperatorConsole('operator')).toBe(true);
    expect(canUseOperatorConsole('owner')).toBe(false);
  });

  it.each([
    [{ role: 'owner', department: null }, true],
    [{ role: 'staff', department: 'sales' }, true],
    [{ role: 'manager', department: 'management' }, true],
    [{ role: 'manager', department: 'operations' }, false],
    [{ role: 'staff', department: 'finance' }, false],
    [{ role: 'operator', department: 'sales' }, false],
  ] as const)('quote outcomes: %o → %s', (actor, allowed) => {
    expect(canRecordQuoteOutcome(actor)).toBe(allowed);
  });
  it.each([
    [{ role: 'staff', department: 'operations' }, false, false],
    [{ role: 'staff', department: 'operations' }, true, true],
    [{ role: 'manager', department: 'operations' }, false, true],
    [{ role: 'staff', department: 'sales' }, false, true],
    [{ role: 'owner', department: null }, false, true],
  ] as const)('money on a page: %o with the setting %s → %s', (actor, setting, sees) => {
    expect(seesFinancials(actor, setting)).toBe(sees);
  });
  it.each([
    [{ role: 'owner', department: null }, true],
    [{ role: 'manager', department: 'operations' }, true],
    [{ role: 'staff', department: 'sales' }, true],
    [{ role: 'staff', department: 'management' }, true],
    [{ role: 'staff', department: 'finance' }, false],
    [{ role: 'operator', department: 'sales' }, false],
  ] as const)('tenders: %o → %s', (actor, allowed) => {
    expect(canWorkTenders(actor)).toBe(allowed);
  });
});

describe('approvalRecipients', () => {
  const member = (
    id: string,
    role: 'staff' | 'manager' | 'owner',
    department: 'sales' | 'operations' | null,
    isActive = true,
  ) => ({
    id,
    role,
    department,
    isActive,
    approvalLimitMinor: null,
  });
  const team = [
    member('sara', 'staff', 'sales'),
    member('imran', 'staff', 'operations'),
    member('reema', 'manager', 'sales'),
    member('khalid', 'owner', null),
    member('gone', 'staff', 'sales', false),
  ];

  it('notifies the department members who may decide', () => {
    expect(
      approvalRecipients(team, { kind: 'send_quote', amountMinor: 1000, department: 'sales' }, DEFAULT_RULES),
    ).toEqual(['sara', 'reema']);
  });

  it('above the staff limit, only those who may decide', () => {
    expect(
      approvalRecipients(
        team,
        { kind: 'send_quote', amountMinor: 6_000_000, department: 'sales' },
        DEFAULT_RULES,
      ),
    ).toEqual(['reema']);
  });

  it('when nobody in the department can decide, the managers and owner who can', () => {
    expect(
      approvalRecipients(
        team,
        { kind: 'send_quote', amountMinor: 30_000_000, department: 'sales' },
        DEFAULT_RULES,
      ),
    ).toEqual(['khalid']);
    expect(
      approvalRecipients(
        team,
        { kind: 'post_supplier_invoice', amountMinor: 1000, department: 'finance' as never },
        DEFAULT_RULES,
      ),
    ).toEqual(['reema', 'khalid']);
  });
});
