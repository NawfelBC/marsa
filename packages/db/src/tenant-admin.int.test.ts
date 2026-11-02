import { newTraceId } from '@marsa/core/trace';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, dbErrorText, testDb } from '../test/factories';
import { writeAudit } from './audit';
import { tenantAdminRepo } from './repos';
import { asOperator, unwrap } from './scope';
import {
  auditLog,
  connections,
  files,
  forwardingRejections,
  loginAttempts,
  messages,
  organizations,
  tenantCrew,
  tenants,
  users,
} from './schema';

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

  it('deletes a company and everything it owns, once its name is typed (B224)', async () => {
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const gone = await createTestTenant(db, { name: 'Leaving Freight LLC' });
    const kept = await createTestTenant(db);
    for (const t of [gone, kept]) {
      await writeAudit(t.scope, { action: 'test.history', summary: 'test' });
      await unwrap(db)
        .insert(organizations)
        .values({ tenantId: t.id, name: 'Customer', nameNormalized: 'customer', kind: 'customer' });
      const [c] = await unwrap(db)
        .insert(connections)
        .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
        .returning({ id: connections.id });
      await unwrap(db)
        .insert(messages)
        .values({
          tenantId: t.id,
          connectionId: c!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: newTraceId(),
          rawStorageKey: `${t.id}/raw/a.eml`,
        });
      await unwrap(db)
        .insert(files)
        .values({
          tenantId: t.id,
          storageKey: `${t.id}/files/rates.xlsx`,
          filename: 'rates.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          sizeBytes: 10,
          sha256: newTraceId(),
          source: 'upload',
          uploadedBy: t.owner.id,
        });
    }
    const alias = `leaving-${gone.id.slice(0, 8)}@usemarsa.com`;
    await unwrap(db)
      .insert(connections)
      .values({
        tenantId: gone.id,
        kind: 'forwarding',
        status: 'connected',
        displayName: 'Forwarding',
        config: { address: alias },
      });
    await unwrap(db).insert(loginAttempts).values({ email: gone.owner.email, succeeded: false });
    await unwrap(db)
      .insert(forwardingRejections)
      .values({ account: 'pilot', uid: 1, uidValidity: '1', reason: 'sender', alias });
    const rows = async (tenantId: string) =>
      (
        await unwrap(db).execute<{ n: number }>(sql`
          select (select count(*) from audit_log where tenant_id = ${tenantId})
               + (select count(*) from users where tenant_id = ${tenantId})
               + (select count(*) from organizations where tenant_id = ${tenantId})
               + (select count(*) from messages where tenant_id = ${tenantId})
               + (select count(*) from files where tenant_id = ${tenantId})
               + (select count(*) from tenant_crew where tenant_id = ${tenantId})
               + (select count(*) from tenants where id = ${tenantId}) as n`)
      ).rows[0]!.n;
    const keptBefore = await rows(kept.id);

    expect(await tenantAdminRepo.deleteTenant(op, gone.id, { confirmName: 'Leaving Freight' })).toEqual({
      ok: false,
      reason: 'name_mismatch',
    });
    expect(Number(await rows(gone.id))).toBeGreaterThan(0);

    const deleted = await tenantAdminRepo.deleteTenant(op, gone.id, { confirmName: ' Leaving Freight LLC ' });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.storageKeys.sort()).toEqual([`${gone.id}/files/rates.xlsx`, `${gone.id}/raw/a.eml`]);
    expect(Number(await rows(gone.id))).toBe(0);
    expect(await rows(kept.id)).toBe(keptBefore);
    expect(await unwrap(db).select().from(users).where(eq(users.email, gone.owner.email))).toHaveLength(0);
    expect(
      await unwrap(db).select().from(loginAttempts).where(eq(loginAttempts.email, gone.owner.email)),
    ).toHaveLength(0);
    expect(
      await unwrap(db).select().from(forwardingRejections).where(eq(forwardingRejections.alias, alias)),
    ).toHaveLength(0);
    const [record] = await unwrap(db)
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'operator.tenant_deleted'), eq(auditLog.subjectId, gone.id)));
    expect(record).toMatchObject({ tenantId: null, actorType: 'operator', actorUserId: operator.id });
    expect(await tenantAdminRepo.deleteTenant(op, gone.id, { confirmName: 'Leaving Freight LLC' })).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('naming one company for deletion opens no other company’s audit trail (B224)', async () => {
    const named = await createTestTenant(db);
    const other = await createTestTenant(db);
    const id = await writeAudit(other.scope, { action: 'test.history', summary: 'test' });
    const error = await dbErrorText(
      unwrap(db).transaction(async (tx) => {
        await tx.execute(sql`select set_config('marsa.delete_tenant', ${named.id}, true)`);
        await tx.delete(auditLog).where(eq(auditLog.id, id));
      }),
    );
    expect(error).toMatch(/append-only/);
  });
});
