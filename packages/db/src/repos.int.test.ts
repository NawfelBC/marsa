import { newTraceId } from '@marsa/core/trace';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, dbErrorText, testDb } from '../test/factories';
import { writeAudit } from './audit';
import { hashPassword, newToken, verifyPassword } from './passwords';
import {
  authRepo,
  auditRepo,
  customersRepo,
  opsRepo,
  organizationsRepo,
  shipmentsRepo,
  tenantsRepo,
  usersRepo,
} from './repos';
import { asOperator, asSystem, forTenant, unwrap } from './scope';
import { approvals, auditLog, documentRequirements, quotes, tenants, users } from './schema';
import { deleteTenantData } from './seed';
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
    // A list saved as a whole: a currency taken out of the rates is removed, not merged back.
    await tenantsRepo.updateSettings(asOp, { invoices: { fx: { rates: { USD: 3.7, EUR: 4.0 } } } });
    await tenantsRepo.updateSettings(asOp, { invoices: { fx: { rates: { USD: 3.68 } } } }, [
      'invoices.fx.rates',
    ]);
    expect((await tenantsRepo.getRules(t.scope)).invoices.fx.rates).toEqual({ USD: 3.68 });
  });

  it('unknown keys save nothing, and a save that changes nothing writes no audit entry', async () => {
    const t = await createTestTenant(db);
    const typo = await tenantsRepo.updateSettings(t.scope, { pricing: { defaultMarkupPrcent: -5 } });
    expect(typo.ok).toBe(false);
    if (!typo.ok) expect(typo.errors.map((e) => e.path)).toEqual(['pricing.defaultMarkupPrcent']);
    const same = await tenantsRepo.updateSettings(t.scope, { pricing: { defaultMarkupPercent: 14 } });
    expect(same).toMatchObject({ ok: true, changes: [] });
    expect(await auditRows(t.id, 'settings.updated')).toHaveLength(0);
    const [row] = await unwrap(db)
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, t.id));
    expect(row?.settings).toEqual({});
  });

  it('the brief goes to the owner until recipients are chosen; timezone follows the tenant row', async () => {
    const t = await createTestTenant(db);
    const rules = await tenantsRepo.getRules(t.scope);
    expect(rules.brief.recipients).toEqual([t.owner.id]);
    expect(rules.general.timezone).toBe('Asia/Dubai');
    await tenantsRepo.updateSettings(t.scope, { general: { timezone: 'Asia/Riyadh' } });
    const [row] = await unwrap(db)
      .select({ timezone: tenants.timezone })
      .from(tenants)
      .where(eq(tenants.id, t.id));
    expect(row?.timezone).toBe('Asia/Riyadh');
    await tenantsRepo.updateSettings(t.scope, { brief: { recipients: [] } });
    expect((await tenantsRepo.getRules(t.scope)).brief.recipients).toEqual([]);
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
    // Deactivation revokes outstanding links, so reactivating does not bring them back.
    expect(await authRepo.inspectUserToken(asSystem(db), 'invite', invite.rawToken, new Date())).toEqual({
      ok: false,
      problem: 'used',
    });
    await usersRepo.setUserActive(t.scope, invite.userId, true);
    expect(await authRepo.inspectUserToken(asSystem(db), 'invite', invite.rawToken, new Date())).toEqual({
      ok: false,
      problem: 'used',
    });
  });

  it('using one link revokes every other outstanding link of the user', async () => {
    const t = await createTestTenant(db);
    const invite = await usersRepo.inviteUser(
      t.scope,
      { email: `both-${Date.now()}@test.marsa`, name: 'Both Links', role: 'staff', department: null },
      new Date(),
    );
    if (!invite.ok) throw new Error('invite failed');
    const system = asSystem(db);
    const reset = newToken();
    await authRepo.createUserToken(system, {
      userId: invite.userId,
      tenantId: t.id,
      purpose: 'password_reset',
      tokenHash: reset.hash,
      expiresAt: new Date(Date.now() + 3600_000),
      createdBy: null,
    });
    const used = await authRepo.consumeTokenAndSetPassword(system, {
      purpose: 'password_reset',
      raw: reset.raw,
      passwordHash: await hashPassword('reset-password-123'),
      now: new Date(),
    });
    expect(used.ok).toBe(true);
    // The old invite link can no longer set a password.
    expect(
      await authRepo.consumeTokenAndSetPassword(system, {
        purpose: 'invite',
        raw: invite.rawToken,
        passwordHash: await hashPassword('hijack-password-123'),
        now: new Date(),
      }),
    ).toEqual({ ok: false, problem: 'used' });
  });

  it('an invite link is dead once the user has a password, even if unused', async () => {
    const t = await createTestTenant(db);
    const invite = await usersRepo.inviteUser(
      t.scope,
      { email: `pw-${Date.now()}@test.marsa`, name: 'Has Password', role: 'staff', department: null },
      new Date(),
    );
    if (!invite.ok) throw new Error('invite failed');
    await unwrap(db)
      .update(users)
      .set({ passwordHash: await hashPassword('set-elsewhere-123') })
      .where(eq(users.id, invite.userId));
    expect(await authRepo.inspectUserToken(asSystem(db), 'invite', invite.rawToken, new Date())).toEqual({
      ok: false,
      problem: 'used',
    });
  });

  it('counts recent reset links for the rate limit', async () => {
    const t = await createTestTenant(db);
    const system = asSystem(db);
    for (let i = 0; i < 2; i++) {
      await authRepo.createUserToken(system, {
        userId: t.owner.id,
        tenantId: t.id,
        purpose: 'password_reset',
        tokenHash: newToken().hash,
        expiresAt: new Date(Date.now() + 3600_000),
        createdBy: null,
      });
    }
    const since = new Date(Date.now() - 3600_000);
    expect(await authRepo.countTokensSince(system, t.owner.id, 'password_reset', since)).toBe(2);
    expect(await authRepo.countTokensSince(system, t.owner.id, 'invite', since)).toBe(0);
  });

  it('refuses inviting an email that already exists (case-insensitive)', async () => {
    const t = await createTestTenant(db);
    const result = await usersRepo.inviteUser(
      t.scope,
      { email: t.owner.email.toUpperCase(), name: 'Dup', role: 'staff', department: null },
      new Date(),
    );
    expect(result).toEqual({ ok: false, error: 'on_team' });
    // An account in another tenant is reported without saying where it lives.
    const other = await createTestTenant(db);
    expect(
      await usersRepo.inviteUser(
        other.scope,
        { email: t.owner.email, name: 'Dup', role: 'staff', department: null },
        new Date(),
      ),
    ).toEqual({ ok: false, error: 'email_unavailable' });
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

  it('two owners removing each other at the same moment still leave one active owner', async () => {
    for (let run = 0; run < 10; run++) {
      const t = await createTestTenant(db);
      const second = await createTestUser(db, t.id, { role: 'owner' });
      const results = await Promise.all([
        usersRepo.setUserActive(t.scope, second.id, false),
        usersRepo.updateUser(t.scopeFor(second.id), t.owner.id, { role: 'manager' }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const owners = await unwrap(db)
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.tenantId, t.id), eq(users.role, 'owner'), eq(users.isActive, true)));
      expect(owners).toHaveLength(1);
    }
  });

  it('the user.updated entry records only the changed fields, before and after', async () => {
    const t = await createTestTenant(db);
    const staff = await createTestUser(db, t.id, { role: 'staff', department: 'sales' });
    await usersRepo.updateUser(t.scope, staff.id, { role: 'manager', department: 'sales' });
    const [row] = await auditRows(t.id, 'user.updated');
    expect(row?.details).toEqual({ changes: { role: { from: 'staff', to: 'manager' } } });
    expect(await usersRepo.updateUser(t.scope, staff.id, { role: 'manager' })).toEqual({ ok: true });
    expect(await auditRows(t.id, 'user.updated')).toHaveLength(1);
  });
});

describe('shipments', () => {
  it('creates a shipment with its requirements from the templates and the customer rules', async () => {
    const t = await createTestTenant(db);
    const customer = await organizationsRepo.createOrganization(t.scope, {
      name: 'Rule Customer',
      kind: 'customer',
      flags: { requiresCertificateOfOrigin: true },
    });
    const shipment = await shipmentsRepo.createShipment(
      t.scope,
      {
        ref: 'tst-1',
        mode: 'sea_fcl',
        direction: 'import',
        stage: 'booked',
        customerId: customer.id,
        originCode: 'CNNGB',
        eta: new Date('2026-11-20T06:00:00Z'),
      },
      { generateRequirements: true },
    );
    expect(shipment.ref).toBe('TST-1');
    const rows = await unwrap(db)
      .select({ docType: documentRequirements.docType, dueAt: documentRequirements.dueAt })
      .from(documentRequirements)
      .where(eq(documentRequirements.shipmentId, shipment.id));
    expect(rows.map((r) => r.docType).sort()).toEqual(
      [
        'arrival_notice',
        'bill_of_lading',
        'booking_confirmation',
        'certificate_of_origin',
        'commercial_invoice',
        'packing_list',
      ].sort(),
    );
    expect(rows.find((r) => r.docType === 'commercial_invoice')?.dueAt).toEqual(
      new Date('2026-11-17T06:00:00Z'),
    );
  });
});

describe('list figures counted per row', () => {
  // A select-list subquery once compared the inner table with itself: every customer showed 0.
  it("customers: active shipments, open quotes and the last shipment are each customer's own", async () => {
    const t = await createTestTenant(db);
    const customer = (name: string) =>
      organizationsRepo.createOrganization(t.scope, { name, kind: 'customer' });
    const busy = await customer('Busy Trading');
    const quiet = await customer('Quiet Trading');
    const ship = (ref: string, stage: 'booked' | 'closed') =>
      shipmentsRepo.createShipment(t.scope, {
        ref,
        mode: 'air',
        direction: 'import',
        stage,
        customerId: busy.id,
      });
    await ship('lf-1', 'booked');
    await ship('lf-2', 'booked');
    await ship('lf-3', 'closed');
    const quote = (n: number, status: 'sent' | 'draft' | 'won') =>
      unwrap(db)
        .insert(quotes)
        .values({ tenantId: t.id, number: `Q-${n}`, status, customerId: busy.id });
    await quote(1, 'sent');
    await quote(2, 'draft');
    await quote(3, 'won');
    const rows = await customersRepo.listCustomers(t.scope, {
      today: '2026-10-27',
      yearStart: new Date('2026-01-01T00:00:00Z'),
    });
    const of = (id: string) => rows.find((r) => r.id === id)!;
    expect(of(busy.id)).toMatchObject({
      activeShipments: 2,
      openQuotes: 2,
      quotesThisYear: 3,
      wonThisYear: 1,
      marginRules: 0,
      followupDrafted: false,
    });
    // The draft is noted before the sent quote (it waits on the team).
    expect(of(busy.id).quoteInProgress?.status).toBe('draft');
    expect(of(quiet.id)).toMatchObject({ quotesThisYear: 0, quoteInProgress: null });
    expect(of(busy.id).lastShipmentAt).not.toBeNull();
    expect(of(quiet.id)).toMatchObject({ activeShipments: 0, openQuotes: 0, lastShipmentAt: null });
  });

  it("ops tenant list: each tenant's user count", async () => {
    const t = await createTestTenant(db);
    await createTestUser(db, t.id, { role: 'manager' });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' }, newTraceId());
    const row = (await opsRepo.listTenantsForOps(op)).find((r) => r.id === t.id);
    expect(row?.userCount).toBe(2);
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

  it('counts failures from one IP only when asked (B123: the lock is per email and IP)', async () => {
    const system = asSystem(db);
    const email = `lock-ip-${Date.now()}@test.marsa`;
    const since = new Date(Date.now() - 15 * 60_000);
    for (const ip of ['10.0.0.1', '10.0.0.1', '10.0.0.2', null])
      await authRepo.recordLoginAttempt(system, { email, ip, succeeded: false });
    expect(await authRepo.countFailedLogins(system, email, since)).toBe(4);
    expect(await authRepo.countFailedLogins(system, email, since, { ip: '10.0.0.1' })).toBe(2);
    expect(await authRepo.countFailedLogins(system, email, since, { ip: '10.0.0.3' })).toBe(0);
    expect(await authRepo.countFailedLogins(system, email, since, { ip: null })).toBe(1);
    expect(await authRepo.oldestFailedLoginSince(system, email, since, { ip: '10.0.0.3' })).toBeNull();
    expect(await authRepo.oldestFailedLoginSince(system, email, since, { ip: '10.0.0.2' })).toBeInstanceOf(
      Date,
    );
  });

  it('serialises attempts for one email, so parallel attempts each see the ones before them', async () => {
    const system = asSystem(db);
    const email = `parallel-${Date.now()}@test.marsa`;
    const since = new Date(Date.now() - 60_000);
    const seen = await Promise.all(
      Array.from({ length: 8 }, () =>
        authRepo.withLoginLock(system, email, async (locked) => {
          const before = await authRepo.countFailedLogins(locked, email, since);
          await authRepo.recordLoginAttempt(locked, { email, ip: null, succeeded: false });
          return before;
        }),
      ),
    );
    expect(seen.sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('Microsoft Entra link', () => {
  it('binds the first oid and refuses a different one later', async () => {
    const t = await createTestTenant(db);
    const system = asSystem(db);
    expect(await authRepo.linkEntraAccount(system, t.owner.id, 'oid-real')).toBe('linked');
    expect(await authRepo.linkEntraAccount(system, t.owner.id, 'oid-real')).toBe('matches');
    expect(await authRepo.linkEntraAccount(system, t.owner.id, 'oid-attacker')).toBe('mismatch');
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

  it('even with the opt-in, rows of a non-demo tenant cannot be deleted', async () => {
    const t = await createTestTenant(db);
    const id = await writeAudit(t.scope, { action: 'test.real_client', summary: 'test' });
    const error = await dbErrorText(
      unwrap(db).transaction(async (tx) => {
        await tx.execute(sql`set local marsa.allow_audit_delete = 'on'`);
        await tx.delete(auditLog).where(eq(auditLog.id, id));
      }),
    );
    expect(error).toMatch(/append-only/);
    expect(await dbErrorText(unwrap(db).transaction((tx) => deleteTenantData(tx as never, t.id)))).toMatch(
      /only clears demo tenants/,
    );
  });

  it('only a transaction that opts in (demo reset) may delete rows', async () => {
    const t = await createTestTenant(db, { isDemo: true });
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
