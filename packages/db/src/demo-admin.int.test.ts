import { anchorNow } from '@marsa/core/anchor';
import { newTraceId } from '@marsa/core/trace';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, createTestUser, dbErrorText, testDb } from '../test/factories';
import { crewSystemRepo, demoAdminRepo, opsRepo, tenantsRepo } from './repos';
import { asOperator, asSystem, unwrap } from './scope';
import {
  aiCalls,
  auditLog,
  briefs,
  connections,
  jobEvents,
  messages,
  quotes,
  tenantCrew,
  tenants,
  users,
} from './schema';

// "Make it today" (09 §3.2): the demo tenant's timestamps move by the exact gap and its dates by whole
// days, its audit trail too, the demo clock returns to real time, and nothing else can be moved.

const db = testDb();
afterAll(() => db.close());

describe('demo dates moved to today', () => {
  it('moves timestamps, dates, JSON dates and the audit trail; the clock is real time again', async () => {
    const t = await createTestTenant(db, { name: 'Shift Demo', isDemo: true });
    const owner = (await createTestUser(db, t.id, { role: 'owner' })).id;
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const d = unwrap(db);
    const anchor = { date: '2026-10-27', time: '09:46', timeZone: 'Asia/Dubai' };
    const seededAt = new Date('2026-10-27T05:46:00Z');
    await d.insert(auditLog).values({
      tenantId: t.id,
      actorType: 'operator',
      action: 'demo.seeded',
      summary: 'Demo data loaded',
      details: { anchor },
      traceId: newTraceId(),
      createdAt: seededAt,
    });
    await d.insert(auditLog).values({
      tenantId: t.id,
      actorType: 'crew',
      action: 'quote.drafted',
      summary: 'Pricing Officer drafted Q-SHIFT',
      traceId: newTraceId(),
      createdAt: seededAt,
    });
    // Two briefs on consecutive days: a naive one-day move would collide on the unique key.
    for (const forDate of ['2026-10-26', '2026-10-27'])
      await d.insert(briefs).values({
        tenantId: t.id,
        recipientUserId: owner,
        forDate,
        periodStart: new Date(`${forDate}T03:00:00Z`),
        periodEnd: new Date(`${forDate}T03:30:00Z`),
        content: {},
        textRendered: 'Good morning',
      });
    const [q] = await d
      .insert(quotes)
      .values({
        tenantId: t.id,
        number: 'Q-SHIFT',
        cargo: { readyDate: '2026-10-29' },
        validUntil: '2026-10-31',
        requestReceivedAt: new Date('2026-10-27T05:41:19Z'),
      })
      .returning({ id: quotes.id });

    // Three days and two hours later, real time.
    const realNow = new Date(seededAt.getTime() + (3 * 24 + 2) * 3_600_000);
    const out = await demoAdminRepo.shiftDemoToToday(op, { tenantId: t.id, realNow });
    expect(out).toMatchObject({
      deltaDays: 3,
      deltaMs: (3 * 24 + 2) * 3_600_000,
      anchor: { date: '2026-10-30', time: '11:46' },
    });

    const [moved] = await d.select().from(quotes).where(eq(quotes.id, q!.id));
    expect(moved!.validUntil).toBe('2026-11-03');
    expect((moved!.cargo as { readyDate: string }).readyDate).toBe('2026-11-01');
    expect(moved!.requestReceivedAt!.toISOString()).toBe('2026-10-30T07:41:19.000Z');
    const days = (await d.select({ forDate: briefs.forDate }).from(briefs).where(eq(briefs.tenantId, t.id)))
      .map((b) => b.forDate)
      .sort();
    expect(days).toEqual(['2026-10-29', '2026-10-30']);
    const [seeded] = await d
      .select({ at: auditLog.createdAt })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, t.id), eq(auditLog.action, 'quote.drafted')));
    expect(seeded!.at.getTime()).toBe(seededAt.getTime() + out!.deltaMs);
    // The demo clock now reads real time (to the minute of the new anchor).
    const now = await tenantsRepo.businessNow(t.scope, realNow);
    expect(Math.abs(now.getTime() - anchorNow(out!.anchor).getTime())).toBeLessThan(60_000);
  });

  it('a real company cannot be moved, and its audit trail stays append-only', async () => {
    const t = await createTestTenant(db, { name: 'Real Forwarder' });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    expect(await demoAdminRepo.shiftDemoToToday(op, { tenantId: t.id, realNow: new Date() })).toBeNull();
    const [row] = await unwrap(db)
      .insert(auditLog)
      .values({ tenantId: t.id, actorType: 'system', action: 'x', summary: 'x', traceId: newTraceId() })
      .returning({ id: auditLog.id });
    const error = await dbErrorText(
      unwrap(db).transaction(async (tx) => {
        await tx.execute(`set local marsa.allow_audit_shift = 'on'`);
        await tx
          .update(auditLog)
          .set({ createdAt: new Date(0) })
          .where(eq(auditLog.id, row!.id));
      }),
    );
    expect(error).toContain('append-only');
  });
});

describe('demo scenario runs (09 §3.3)', () => {
  it('reads the clicks and what the crew did on their traces, for one tenant only', async () => {
    const t = await createTestTenant(db, { name: 'Scenario Demo', isDemo: true });
    const other = await createTestTenant(db, { name: 'Other Demo', isDemo: true });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const trace = newTraceId();
    const op = asOperator(db, { userId: operator.id, role: 'operator' }, trace);
    const d = unwrap(db);
    const [c] = await d
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Demo mail' })
      .returning({ id: connections.id });
    const [m] = await d
      .insert(messages)
      .values({
        tenantId: t.id,
        connectionId: c!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: 'demo-scenario:x',
      })
      .returning({ id: messages.id });
    await opsRepo.writeOperatorAudit(op, {
      tenantId: t.id,
      action: 'demo.scenario',
      summary: 'ran scenario 1',
      details: { key: 'quote_request', runId: 'run-1', step: 1, messageId: m!.id },
    });
    // A malformed row (no run id) is skipped, and another tenant's rows never show.
    await opsRepo.writeOperatorAudit(op, {
      tenantId: t.id,
      action: 'demo.scenario',
      summary: 'x',
      details: {},
    });
    await opsRepo.writeOperatorAudit(op, {
      tenantId: other.id,
      action: 'demo.scenario',
      summary: 'other',
      details: { key: 'quote_request', runId: 'run-other', step: 1 },
    });
    await d.insert(auditLog).values([
      { tenantId: t.id, actorType: 'crew', action: 'quote.drafted', summary: 'drafted', traceId: trace },
      { tenantId: other.id, actorType: 'crew', action: 'invoice.checked', summary: 'x', traceId: trace },
    ]);
    await d.insert(jobEvents).values([
      {
        tenantId: t.id,
        jobName: 'quote.price',
        jobId: 'j1',
        status: 'failed',
        error: 'boom',
        traceId: trace,
      },
      { tenantId: t.id, jobName: 'quote.price', jobId: 'j1', status: 'retrying', traceId: trace },
    ]);
    // An AI call with no offline recording whose caller went on with its written fallback.
    const aiCall = {
      promptKey: 'rates.draft_request',
      promptVersion: 1,
      provider: 'fake',
      model: 'fake:replay',
      tier: 'fast' as const,
      errorKind: 'provider_error' as const,
      errorMessage: 'No recording for rates.draft_request (e136fc37d563). Input: {}',
      traceId: trace,
    };
    await d.insert(aiCalls).values([
      { ...aiCall, tenantId: t.id },
      { ...aiCall, tenantId: other.id },
      { ...aiCall, tenantId: t.id, errorMessage: 'timeout' },
    ]);

    const runs = await demoAdminRepo.scenarioRuns(op, t.id);
    expect(runs).toEqual([
      expect.objectContaining({
        runId: 'run-1',
        key: 'quote_request',
        step: 1,
        traceId: trace,
        messageId: m!.id,
      }),
    ]);
    const progress = await demoAdminRepo.scenarioProgress(op, t.id, {
      traceIds: [trace],
      messageIds: [m!.id],
    });
    expect(progress.actions.map((a) => a.action)).toEqual(['quote.drafted']);
    expect(progress.failures).toEqual([
      expect.objectContaining({ jobName: 'quote.price', error: 'boom' }),
      expect.objectContaining({ jobName: 'rates.draft_request', error: aiCall.errorMessage }),
    ]);
    expect(progress.messages).toEqual([{ id: m!.id, status: 'new' }]);
    expect(await demoAdminRepo.scenarioProgress(op, t.id, { traceIds: [], messageIds: [] })).toEqual({
      actions: [],
      failures: [],
      messages: [],
    });
  });
});

describe('demo AI mode (09 §3.5)', () => {
  it('switches a demo tenant offline and back, audited, keeping its other AI settings', async () => {
    const t = await createTestTenant(db, { name: 'Offline Demo', isDemo: true });
    const real = await createTestTenant(db, { name: 'Real Co' });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const d = unwrap(db);
    await d
      .update(tenants)
      .set({ aiConfig: { monthlyBudgetUsd: 50 } })
      .where(eq(tenants.id, t.id));
    expect(await demoAdminRepo.setAiOffline(op, t.id, true)).toBe(true);
    const [row] = await d.select({ c: tenants.aiConfig }).from(tenants).where(eq(tenants.id, t.id));
    expect(row!.c).toEqual({ monthlyBudgetUsd: 50, offline: true });
    expect(await demoAdminRepo.offlineDemoTenants(op)).toContain(t.id);
    expect(await demoAdminRepo.setAiOffline(op, t.id, false)).toBe(true);
    expect(await demoAdminRepo.offlineDemoTenants(op)).not.toContain(t.id);
    const audit = await d
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, t.id), eq(auditLog.action, 'demo.ai_mode')));
    expect(audit).toHaveLength(2);
    // A real company's AI is never switched from the demo controls.
    expect(await demoAdminRepo.setAiOffline(op, real.id, true)).toBe(false);
  });
});

describe('demo controls in the audit trail (09 §3.4)', () => {
  it('pauses and resumes the crew, clears the outbox and advances the clock without moving the anchor', async () => {
    const t = await createTestTenant(db, { name: 'Controls Demo', isDemo: true });
    const real = await createTestTenant(db, { name: 'Real Controls' });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const system = asSystem(db);
    const anchor = { date: '2026-10-27', time: '09:46', timeZone: 'Asia/Dubai' };
    const seededAt = new Date(Date.now() - 60_000);
    await unwrap(db).insert(auditLog).values({
      tenantId: t.id,
      actorType: 'operator',
      action: 'demo.seeded',
      summary: 'Demo data loaded',
      details: { anchor },
      traceId: newTraceId(),
      createdAt: seededAt,
    });

    expect(await crewSystemRepo.crewHold(system, t.id)).toBe(null);
    expect(await demoAdminRepo.setCrewPaused(op, t.id, true)).toBe(true);
    expect(await crewSystemRepo.crewHold(system, t.id)).toBe('demo_crew_paused');
    // The scheduled scans skip it too (they fan out over tenants without a tenant in the job).
    await unwrap(db)
      .insert(tenantCrew)
      .values({ tenantId: t.id, roleKey: 'chief_of_staff', enabled: true, mode: 'normal' })
      .onConflictDoNothing();
    expect((await crewSystemRepo.crewTenants(system, 'chief_of_staff')).map((x) => x.tenantId)).not.toContain(
      t.id,
    );
    expect((await crewSystemRepo.activeTenants(system)).map((x) => x.tenantId)).not.toContain(t.id);
    expect((await demoAdminRepo.demoControlState(op, t.id)).paused).toBe(true);
    expect(await demoAdminRepo.setCrewPaused(op, t.id, false)).toBe(true);
    expect(await crewSystemRepo.crewHold(system, t.id)).toBe(null);
    expect((await crewSystemRepo.crewTenants(system, 'chief_of_staff')).map((x) => x.tenantId)).toContain(
      t.id,
    );
    // A real company is never paused from the demo controls.
    expect(await demoAdminRepo.setCrewPaused(op, real.id, true)).toBe(false);
    expect(await crewSystemRepo.crewHold(system, real.id)).toBe(null);

    expect(await demoAdminRepo.clearOutbox(op, t.id)).toBe(true);
    expect((await demoAdminRepo.demoControlState(op, t.id)).outboxClearedAt).toBeInstanceOf(Date);

    const realNow = new Date();
    const out = await demoAdminRepo.advanceDemoClock(op, { tenantId: t.id, hours: 48, realNow });
    // From the anchor, whatever minutes passed since the seed: the same "now" on every run.
    expect(out?.anchor).toEqual({ date: '2026-10-29', time: '09:46', timeZone: 'Asia/Dubai' });
    const after = await tenantsRepo.businessNow(t.scope, realNow);
    expect(Math.abs(after.getTime() - (anchorNow(anchor).getTime() + 48 * 3_600_000))).toBeLessThan(60_000);
    // A second jump goes on from the first.
    const again = await demoAdminRepo.advanceDemoClock(op, { tenantId: t.id, hours: 6, realNow: new Date() });
    expect(again?.anchor).toEqual({ date: '2026-10-29', time: '15:46', timeZone: 'Asia/Dubai' });
    // Recordings stay keyed on the seed's anchor (D21).
    expect((await tenantsRepo.demoAnchorInstant(t.scope))?.toISOString()).toBe(
      anchorNow(anchor).toISOString(),
    );
    expect(await demoAdminRepo.advanceDemoClock(op, { tenantId: real.id, hours: 2, realNow })).toBeNull();
    expect(await demoAdminRepo.advanceDemoClock(op, { tenantId: t.id, hours: 0, realNow })).toBeNull();
  });
});

describe('kiosk links (09 §3.8)', () => {
  it('hold while the operator is active and until revoked', async () => {
    const t = await createTestTenant(db, { name: 'Kiosk Demo', isDemo: true });
    const operator = await createTestUser(db, null, { role: 'operator' });
    const op = asOperator(db, { userId: operator.id, role: 'operator' });
    const system = asSystem(db);
    const issuedAt = new Date(Date.now() - 1000);
    const link = { tenantId: t.id, operatorId: operator.id, issuedAt };
    expect(await demoAdminRepo.kioskLinkValid(system, link)).toBe(true);
    expect(await demoAdminRepo.revokeKioskLinks(op, t.id)).toBe(true);
    expect(await demoAdminRepo.kioskLinkValid(system, link)).toBe(false);
    // A link made after the revocation works.
    expect(
      await demoAdminRepo.kioskLinkValid(system, { ...link, issuedAt: new Date(Date.now() + 1000) }),
    ).toBe(true);
    // An operator no longer active ends their links.
    await unwrap(db).update(users).set({ isActive: false }).where(eq(users.id, operator.id));
    expect(
      await demoAdminRepo.kioskLinkValid(system, { ...link, issuedAt: new Date(Date.now() + 1000) }),
    ).toBe(false);
  });
});
