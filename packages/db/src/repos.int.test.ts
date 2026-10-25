import { newTraceId } from '@marsa/core/trace';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, dbErrorText, testDb } from '../test/factories';
import { writeAudit } from './audit';
import { hashPassword, newToken, verifyPassword } from './passwords';
import { authRepo, auditRepo, tenantsRepo, usersRepo } from './repos';
import { asSystem, forTenant, unwrap } from './scope';
import { approvals, auditLog, users } from './schema';
import { nextSequenceValue } from './sequences';

const db = testDb();
afterAll(() => db.close());

async function auditRows(tenantId: string, action: string) {
  return unwrap(db)
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, action)));
}

describe('settings (02 §2.2)', () => {
  it('a save writes exactly one settings.updated entry listing only the changed keys', async () => {
    const t = await createTestTenant(db);
    const result = await tenantsRepo.updateSettings(t.scope, {
      pricing: { defaultMarkupPercent: 16 },
      brief: { time: '07:45' },
    });
    expect(result.ok).toBe(true);
    const rows = await auditRows(t.id, 'settings.updated');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.details).toEqual({
      changes: [
        { path: 'brief.time', before: '07:30', after: '07:45' },
        { path: 'pricing.defaultMarkupPercent', before: 14, after: 16 },
      ],
    });
    expect(rows[0]!.actorUserId).toBe(t.owner.id);
    expect((await tenantsRepo.getRules(t.scope)).pricing.defaultMarkupPercent).toBe(16);
  });

  it('invalid values save nothing and return field errors', async () => {
    const t = await createTestTenant(db);
    const result = await tenantsRepo.updateSettings(t.scope, {
      pricing: { defaultMarkupPercent: -3 },
      general: { workingDays: ['funday'] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.path).sort()).toEqual([
      'general.workingDays.0',
      'pricing.defaultMarkupPercent',
    ]);
    expect(await auditRows(t.id, 'settings.updated')).toHaveLength(0);
    expect((await tenantsRepo.getRules(t.scope)).pricing.defaultMarkupPercent).toBe(14);
  });

  it('client roles cannot change operator-only sections; operators can', async () => {
    const t = await createTestTenant(db);
    const refused = await tenantsRepo.updateSettings(t.scope, { invoices: { fx: { rates: { USD: 3.7 } } } });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.errors.map((e) => e.path)).toEqual(['invoices.fx.rates.USD']);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const asOp = forTenant(db, {
      tenantId: t.id,
      traceId: newTraceId(),
      actor: { type: 'operator', userId: operator.id, role: 'operator' },
    });
    expect((await tenantsRepo.updateSettings(asOp, { invoices: { fx: { rates: { USD: 3.7 } } } })).ok).toBe(
      true,
    );
  });

  it('the next read uses the new values (no stale cache)', async () => {
    const t = await createTestTenant(db);
    await tenantsRepo.updateSettings(t.scope, { invoices: { invoiceBatchTime: '15:00' } });
    expect((await tenantsRepo.getRules(t.scope)).invoices.invoiceBatchTime).toBe('15:00');
  });
});

describe('invites and password reset (02 §2.1)', () => {
  it('an invite token sets the password once and then stops working', async () => {
    const t = await createTestTenant(db);
    const invite = await usersRepo.inviteUser(
      t.scope,
      { email: `Sara.${Date.now()}@Test.Marsa`, name: 'Sara Thomas', role: 'staff', department: 'sales' },
      new Date(),
    );
    if (!invite.ok) throw new Error('invite failed');
    const system = asSystem(db);
    const inspected = await authRepo.inspectUserToken(system, 'invite', invite.rawToken, new Date());
    expect(inspected.ok).toBe(true);
    const hash = await hashPassword('a-long-password-123');
    const first = await authRepo.consumeTokenAndSetPassword(system, {
      purpose: 'invite',
      raw: invite.rawToken,
      passwordHash: hash,
      now: new Date(),
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.user.email).toBe(first.user.email.toLowerCase());
    expect(await verifyPassword(first.user.passwordHash, 'a-long-password-123')).toBe(true);
    expect(first.user.sessionVersion).toBe(2);
    const again = await authRepo.consumeTokenAndSetPassword(system, {
      purpose: 'invite',
      raw: invite.rawToken,
      passwordHash: hash,
      now: new Date(),
    });
    expect(again).toEqual({ ok: false, problem: 'used' });
    expect(await auditRows(t.id, 'user.invited')).toHaveLength(1);
  });

  it('expired, unknown and wrong-purpose tokens are refused', async () => {
    const t = await createTestTenant(db);
    const user = await createTestUser(db, t.id, {
      role: 'manager',
      department: 'finance',
      password: 'old-password-123',
    });
    const system = asSystem(db);
    const token = newToken();
    await authRepo.createUserToken(system, {
      userId: user.id,
      tenantId: t.id,
      purpose: 'password_reset',
      tokenHash: token.hash,
      expiresAt: new Date(Date.now() - 1000),
      createdBy: null,
    });
    expect(await authRepo.inspectUserToken(system, 'password_reset', token.raw, new Date())).toEqual({
      ok: false,
      problem: 'expired',
    });
    expect(await authRepo.inspectUserToken(system, 'password_reset', 'nope', new Date())).toEqual({
      ok: false,
      problem: 'unknown',
    });
    const fresh = newToken();
    await authRepo.createUserToken(system, {
      userId: user.id,
      tenantId: t.id,
      purpose: 'password_reset',
      tokenHash: fresh.hash,
      expiresAt: new Date(Date.now() + 3_600_000),
      createdBy: null,
    });
    expect(await authRepo.inspectUserToken(system, 'invite', fresh.raw, new Date())).toEqual({
      ok: false,
      problem: 'unknown',
    });
  });

  it('a new reset link invalidates the previous one', async () => {
    const t = await createTestTenant(db);
    const user = await createTestUser(db, t.id, { role: 'staff', password: 'old-password-123' });
    const system = asSystem(db);
    const first = newToken();
    const second = newToken();
    const expiresAt = new Date(Date.now() + 3_600_000);
    await authRepo.createUserToken(system, {
      userId: user.id,
      tenantId: t.id,
      purpose: 'password_reset',
      tokenHash: first.hash,
      expiresAt,
      createdBy: null,
    });
    await authRepo.createUserToken(system, {
      userId: user.id,
      tenantId: t.id,
      purpose: 'password_reset',
      tokenHash: second.hash,
      expiresAt,
      createdBy: null,
    });
    expect(await authRepo.inspectUserToken(system, 'password_reset', first.raw, new Date())).toEqual({
      ok: false,
      problem: 'used',
    });
    expect((await authRepo.inspectUserToken(system, 'password_reset', second.raw, new Date())).ok).toBe(true);
  });

  it('a deactivated user cannot use a token', async () => {
    const t = await createTestTenant(db);
    const invite = await usersRepo.inviteUser(
      t.scope,
      { email: `gone-${Date.now()}@test.marsa`, name: 'Gone', role: 'staff', department: null },
      new Date(),
    );
    if (!invite.ok) throw new Error('invite failed');
    await usersRepo.setUserActive(t.scope, invite.userId, false);
    expect(await authRepo.inspectUserToken(asSystem(db), 'invite', invite.rawToken, new Date())).toEqual({
      ok: false,
      problem: 'inactive',
    });
  });

  it('refuses inviting an email that already exists (case-insensitive)', async () => {
    const t = await createTestTenant(db);
    const result = await usersRepo.inviteUser(
      t.scope,
      { email: t.owner.email.toUpperCase(), name: 'Dup', role: 'staff', department: null },
      new Date(),
    );
    expect(result).toEqual({ ok: false, error: 'email_taken' });
  });
});

describe('team rules', () => {
  it('deactivating or changing role bumps session_version (signs out everywhere)', async () => {
    const t = await createTestTenant(db);
    const staff = await createTestUser(db, t.id, { role: 'staff' });
    await usersRepo.updateUser(t.scope, staff.id, { role: 'manager' });
    await usersRepo.setUserActive(t.scope, staff.id, false);
    const [row] = await unwrap(db)
      .select({ v: users.sessionVersion, active: users.isActive })
      .from(users)
      .where(eq(users.id, staff.id));
    expect(row).toEqual({ v: 3, active: false });
    await usersRepo.updateUser(t.scope, staff.id, { title: 'Pricing executive' });
    const [after] = await unwrap(db)
      .select({ v: users.sessionVersion })
      .from(users)
      .where(eq(users.id, staff.id));
    expect(after!.v).toBe(3);
  });

  it('the last active owner can be neither demoted nor deactivated', async () => {
    const t = await createTestTenant(db);
    expect(await usersRepo.updateUser(t.scope, t.owner.id, { role: 'manager' })).toEqual({
      ok: false,
      error: 'last_owner',
    });
    expect(await usersRepo.setUserActive(t.scope, t.owner.id, false)).toEqual({
      ok: false,
      error: 'last_owner',
    });
    const second = await createTestUser(db, t.id, { role: 'owner' });
    expect(await usersRepo.updateUser(t.scope, t.owner.id, { role: 'manager' })).toEqual({ ok: true });
    expect(await usersRepo.setUserActive(t.scope, second.id, false)).toEqual({
      ok: false,
      error: 'last_owner',
    });
  });
});

describe('login attempts', () => {
  it('counts failed attempts per email case-insensitively inside the window', async () => {
    const system = asSystem(db);
    const email = `lock-${Date.now()}@test.marsa`;
    for (let i = 0; i < 3; i++)
      await authRepo.recordLoginAttempt(system, {
        email: email.toUpperCase(),
        ip: '10.0.0.1',
        succeeded: false,
      });
    await authRepo.recordLoginAttempt(system, { email, ip: null, succeeded: true });
    expect(await authRepo.countFailedLogins(system, email, new Date(Date.now() - 15 * 60_000))).toBe(3);
    expect(await authRepo.countFailedLogins(system, email, new Date(Date.now() + 1000))).toBe(0);
  });
});

describe('sequences', () => {
  it('hands out unique consecutive numbers under concurrency', async () => {
    const t = await createTestTenant(db);
    const values = await Promise.all(
      Array.from({ length: 25 }, () => nextSequenceValue(t.scope, 'quote', 1180)),
    );
    expect(new Set(values).size).toBe(25);
    expect(Math.min(...values)).toBe(1180);
    expect(Math.max(...values)).toBe(1204);
  });
});

describe('audit log', () => {
  it('is append-only: UPDATE, DELETE and TRUNCATE are refused', async () => {
    const t = await createTestTenant(db);
    const id = await writeAudit(t.scope, { action: 'test.append_only', summary: 'test' });
    expect(
      await dbErrorText(unwrap(db).update(auditLog).set({ summary: 'changed' }).where(eq(auditLog.id, id))),
    ).toMatch(/append-only/);
    expect(await dbErrorText(unwrap(db).delete(auditLog).where(eq(auditLog.id, id)))).toMatch(/append-only/);
    expect(await dbErrorText(unwrap(db).execute(sql`truncate audit_log`))).toMatch(/append-only/);
  });

  it('only a transaction that opts in (demo reset) may delete rows', async () => {
    const t = await createTestTenant(db);
    const id = await writeAudit(t.scope, { action: 'test.demo_reset', summary: 'test' });
    await unwrap(db).transaction(async (tx) => {
      await tx.execute(sql`set local marsa.allow_audit_delete = 'on'`);
      await tx.delete(auditLog).where(eq(auditLog.id, id));
    });
    expect(await unwrap(db).select().from(auditLog).where(eq(auditLog.id, id))).toHaveLength(0);
    // The setting is transaction-local: the next delete is refused again.
    const id2 = await writeAudit(t.scope, { action: 'test.demo_reset', summary: 'test' });
    expect(await dbErrorText(unwrap(db).delete(auditLog).where(eq(auditLog.id, id2)))).toMatch(/append-only/);
  });

  it('records an operator acting as a client user as the operator, with the impersonated user (02 §2.1)', async () => {
    const t = await createTestTenant(db);
    const operator = await createTestUser(db, null, { role: 'operator' });
    const scope = forTenant(db, {
      tenantId: t.id,
      traceId: newTraceId(),
      actor: { type: 'user', userId: t.owner.id, role: 'owner', operatorId: operator.id },
    });
    await tenantsRepo.updateSettings(scope, { pricing: { defaultMarkupPercent: 15 } });
    const [row] = await auditRepo.listAudit(t.scope, { action: 'settings.updated' });
    expect(row).toMatchObject({ actorType: 'operator', actorUserId: operator.id });
    expect(row!.details).toMatchObject({ impersonatedUserId: t.owner.id });
  });
});

describe('constraints', () => {
  it('rejects values outside the enums', async () => {
    const t = await createTestTenant(db);
    expect(
      await dbErrorText(
        unwrap(db)
          .insert(users)
          .values({ tenantId: t.id, email: `x-${Date.now()}@t.m`, name: 'x', role: 'superuser' as never }),
      ),
    ).toMatch(/users_role_check/);
  });

  it('operators have no tenant and client users must have one', async () => {
    const t = await createTestTenant(db);
    expect(
      await dbErrorText(
        unwrap(db)
          .insert(users)
          .values({ tenantId: t.id, email: `op-${Date.now()}@t.m`, name: 'x', role: 'operator' }),
      ),
    ).toMatch(/users_operator_tenant_check/);
    expect(
      await dbErrorText(
        unwrap(db)
          .insert(users)
          .values({ tenantId: null, email: `c-${Date.now()}@t.m`, name: 'x', role: 'staff' }),
      ),
    ).toMatch(/users_operator_tenant_check/);
  });

  it('allows only one live approval per idempotency key (07 §8.7)', async () => {
    const t = await createTestTenant(db);
    const base = {
      tenantId: t.id,
      crewRoleKey: 'pricing_officer' as const,
      kind: 'send_quote' as const,
      title: 'Quote',
      payload: {},
      originalPayload: {},
      idempotencyKey: 'send_quote:q1',
      traceId: newTraceId(),
    };
    await unwrap(db).insert(approvals).values(base);
    expect(await dbErrorText(unwrap(db).insert(approvals).values(base))).toMatch(
      /approvals_idempotency_live_uq/,
    );
    await unwrap(db).update(approvals).set({ status: 'rejected' }).where(eq(approvals.tenantId, t.id));
    await expect(unwrap(db).insert(approvals).values(base)).resolves.toBeDefined();
  });
});
