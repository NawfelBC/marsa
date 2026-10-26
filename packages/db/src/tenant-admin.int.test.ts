import { newTraceId } from '@marsa/core/trace';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, testDb } from '../test/factories';
import { tenantAdminRepo } from './repos';
import { asOperator, unwrap } from './scope';
import { auditLog, connections, tenantCrew, tenants } from './schema';

// Setting a client up from the operator console (02 §2.17): the tenant and its crew, the package, the AI
// budget, connections, all audited without secrets.

const db = testDb();
afterAll(() => db.close());

describe('tenant administration', () => {
  it('creates a tenant with its package crew in draft-only, changes the package, budget and connections', async () => {
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const slug = `gulf-${newTraceId().slice(-6).toLowerCase()}`;
    const created = await tenantAdminRepo.createTenant(op, {
      name: 'Gulf Forwarding LLC',
      slug,
      refPrefix: 'GFL',
      package: 'core',
      timezone: 'Asia/Dubai',
      currency: 'AED',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const crew = () => unwrap(db).select().from(tenantCrew).where(eq(tenantCrew.tenantId, created.tenantId));
    const core = await crew();
    expect(core.find((c) => c.roleKey === 'operations_coordinator')).toMatchObject({
      enabled: true,
      mode: 'draft_only',
    });
    expect(core.find((c) => c.roleKey === 'tender_analyst')).toMatchObject({ enabled: false, mode: 'off' });
    expect(
      await tenantAdminRepo.createTenant(op, {
        name: 'Again',
        slug,
        refPrefix: 'X',
        package: 'core',
        timezone: 'Asia/Dubai',
        currency: 'AED',
      }),
    ).toEqual({ ok: false, error: 'slug_taken' });

    // A role already working keeps its mode when the package grows.
    await unwrap(db)
      .update(tenantCrew)
      .set({ mode: 'normal' })
      .where(
        and(eq(tenantCrew.tenantId, created.tenantId), eq(tenantCrew.roleKey, 'operations_coordinator')),
      );
    expect(await tenantAdminRepo.setPackage(op, created.tenantId, 'full')).toBe(true);
    const full = await crew();
    expect(full.find((c) => c.roleKey === 'operations_coordinator')!.mode).toBe('normal');
    expect(full.find((c) => c.roleKey === 'tender_analyst')).toMatchObject({
      enabled: true,
      mode: 'draft_only',
    });
    await tenantAdminRepo.setPackage(op, created.tenantId, 'core');
    expect((await crew()).find((c) => c.roleKey === 'tender_analyst')).toMatchObject({
      enabled: false,
      mode: 'off',
    });

    await tenantAdminRepo.setAiBudget(op, created.tenantId, { monthlyBudgetUsd: 80 });
    await tenantAdminRepo.setAiBudget(op, created.tenantId, { holdLiftedUntil: '2026-10-28T00:00:00.000Z' });
    const [t] = await unwrap(db)
      .select({ ai: tenants.aiConfig })
      .from(tenants)
      .where(eq(tenants.id, created.tenantId));
    expect(t!.ai).toEqual({ monthlyBudgetUsd: 80, holdLiftedUntil: '2026-10-28T00:00:00.000Z' });

    await tenantAdminRepo.saveConnection(op, created.tenantId, {
      kind: 'zoho_books',
      displayName: 'Zoho Books',
      config: { organizationId: '123', apiDomain: 'com' },
      credentialsEncrypted: Buffer.from('sealed'),
    });
    await tenantAdminRepo.saveConnection(op, created.tenantId, {
      kind: 'zoho_books',
      displayName: 'Zoho Books',
      config: { organizationId: '456', apiDomain: 'com' },
      credentialsEncrypted: Buffer.from('sealed-again'),
    });
    const conns = await unwrap(db)
      .select()
      .from(connections)
      .where(eq(connections.tenantId, created.tenantId));
    expect(conns).toHaveLength(1);
    expect(conns[0]).toMatchObject({ status: 'connected', config: { organizationId: '456' } });
    expect(await tenantAdminRepo.disconnect(op, created.tenantId, conns[0]!.id)).toBe(true);
    const audits = await unwrap(db)
      .select({ action: auditLog.action, details: auditLog.details })
      .from(auditLog)
      .where(eq(auditLog.tenantId, created.tenantId));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'operator.tenant_created',
        'operator.package_changed',
        'operator.ai_budget',
        'operator.connection_saved',
        'operator.connection_removed',
      ]),
    );
    expect(JSON.stringify(audits)).not.toContain('sealed');
  });

  it('one WhatsApp business number belongs to one company (final review #8)', async () => {
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const first = await createTestTenant(db);
    const second = await createTestTenant(db);
    const wa = (tenantId: string) =>
      tenantAdminRepo.saveConnection(op, tenantId, {
        kind: 'whatsapp',
        displayName: 'WhatsApp Business',
        config: { adapter: 'cloud', phoneNumberId: `pn-${first.id}` },
        credentialsEncrypted: Buffer.from('sealed'),
      });
    expect(await wa(first.id)).toEqual({ ok: true });
    expect(await wa(first.id)).toEqual({ ok: true });
    expect(await wa(second.id)).toEqual({ ok: false, reason: 'number_in_use' });
  });
});
