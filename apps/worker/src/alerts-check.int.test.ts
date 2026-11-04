import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { DEFAULT_OPS_THRESHOLDS } from '@marsa/core/ops/alerts';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, opsAlertsRepo } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { alertsCheckJob } from './jobs/alerts-check';

// ops.alerts_check (07 §5): fires through internalNotify to the operator, stays quiet within 30 minutes,
// reminds after, escalates warning to critical at once, and sends "resolved" when the condition clears.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db = connect(url, { max: 2 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

describe('ops.alerts_check', () => {
  it('fires, deduplicates, reminds, escalates and resolves the AI budget alert of one tenant', async () => {
    const [tenant] = await rawDb(db)
      .insert(schema.tenants)
      .values({
        name: `Alerts ${newTraceId().slice(-6)}`,
        slug: `alerts-${newTraceId().slice(-8).toLowerCase()}`,
        refPrefix: 'ALT',
        aiConfig: { monthlyBudgetUsd: 10 },
      })
      .returning({ id: schema.tenants.id, name: schema.tenants.name });
    const key = `ai.budget:${tenant!.id}`;
    const call = (costUsd: number) =>
      rawDb(db).insert(schema.aiCalls).values({
        tenantId: tenant!.id,
        promptKey: 'message.classify',
        promptVersion: 1,
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        tier: 'fast',
        costUsd,
        schemaValid: true,
        traceId: newTraceId(),
      });
    const sent: InternalMessage[] = [];
    const notifier: Notifier = {
      notify: async (m) => {
        sent.push(m);
        return { emailed: ['ops@marsa.test'], notified: [] };
      },
    };
    const clock = fixedClock(new Date());
    const job = alertsCheckJob({
      system: () => asSystem(db),
      clock,
      notifier,
      thresholds: DEFAULT_OPS_THRESHOLDS,
      appUrl: 'https://marsa.test',
      log,
    });
    const mine = () =>
      sent.filter(
        (m) => m.email?.paragraphs.some((p) => p.includes(tenant!.name)) || m.title.includes(tenant!.name),
      );

    await call(8.5); // 85 %: warning
    await job();
    expect(mine().map((m) => m.title)).toEqual([
      `Warning: ${tenant!.name}: 85% of this month's AI budget spent`,
    ]);
    expect(mine()[0]).toMatchObject({
      tenantId: tenant!.id,
      recipients: [{ operatorAlert: true }],
      channels: ['email'],
    });
    expect(mine()[0]!.email?.action?.url).toBe(`https://marsa.test/ops/ai-calls?tenant=${tenant!.id}`);
    expect(await opsAlertsRepo.getAlert(asSystem(db), key)).toMatchObject({
      active: true,
      severity: 'warning',
    });

    // The 80 % warning is sent once, not every 30 minutes (06 §12).
    clock.advanceMs(45 * 60_000);
    await job();
    expect(mine()).toHaveLength(1);

    await call(2); // 105 %: critical, sent at once despite the 30 minutes
    clock.advanceMs(60_000);
    await job();
    expect(mine().at(-1)?.title).toBe(`Alert: ${tenant!.name}: 105% of this month's AI budget spent`);

    // Over budget: reminded hourly.
    clock.advanceMs(31 * 60_000);
    await job();
    expect(mine()).toHaveLength(2);
    clock.advanceMs(30 * 60_000);
    await job();
    expect(mine()).toHaveLength(3);

    await rawDb(db)
      .update(schema.tenants)
      .set({ aiConfig: { monthlyBudgetUsd: 1000 } })
      .where(eq(schema.tenants.id, tenant!.id));
    clock.advanceMs(5 * 60_000);
    await job();
    expect(mine().at(-1)?.title).toBe(`Resolved: ${tenant!.name}: 105% of this month's AI budget spent`);
    expect(await opsAlertsRepo.getAlert(asSystem(db), key)).toMatchObject({ active: false });
    const listed = await opsAlertsRepo.listAlerts(asSystem(db), { tenantId: tenant!.id });
    expect(listed.map((r) => r.alert.key)).toEqual([key]);
  });

  it('watches mail sync only for mailboxes on a real provider, not the demo mailbox', async () => {
    const [tenant] = await rawDb(db)
      .insert(schema.tenants)
      .values({
        name: `Alerts ${newTraceId().slice(-6)}`,
        slug: `alerts-${newTraceId().slice(-8).toLowerCase()}`,
        refPrefix: 'ALM',
      })
      .returning({ id: schema.tenants.id });
    const mailbox = async (kind: 'demo_email' | 'outlook', address: string) => {
      const [c] = await rawDb(db)
        .insert(schema.connections)
        .values({ tenantId: tenant!.id, kind, status: 'connected', displayName: kind, config: {} })
        .returning({ id: schema.connections.id });
      await rawDb(db).insert(schema.mailboxes).values({ tenantId: tenant!.id, connectionId: c!.id, address });
    };
    const boxes = async () =>
      (await opsAlertsRepo.alertSnapshot(asSystem(db), new Date(), DEFAULT_OPS_THRESHOLDS)).tenants.find(
        (t) => t.id === tenant!.id,
      )!.activeMailboxes;
    await mailbox('demo_email', 'ops@demo.test');
    expect(await boxes()).toBe(0);
    await mailbox('outlook', 'ops@client.test');
    expect(await boxes()).toBe(1);
  });

  it("a company's brief schedule comes from its own brief settings (pilot readiness)", async () => {
    // brief.missed read a `schedules` table nothing writes: the alert could never fire.
    const [tenant] = await rawDb(db)
      .insert(schema.tenants)
      .values({
        name: `Brief ${newTraceId().slice(-6)}`,
        slug: `brief-${newTraceId().slice(-8).toLowerCase()}`,
        refPrefix: 'BRF',
        timezone: 'Asia/Dubai',
        settings: { brief: { time: '07:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'] } },
      })
      .returning({ id: schema.tenants.id });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: tenant!.id, roleKey: 'chief_of_staff', enabled: true, mode: 'normal' });
    const monday = new Date('2026-11-02T05:00:00Z'); // 09:00 Dubai
    const snap = await opsAlertsRepo.alertSnapshot(asSystem(db), monday, DEFAULT_OPS_THRESHOLDS);
    expect(snap.tenants.find((t) => t.id === tenant!.id)!.briefSchedule).toEqual({
      cron: '30 7 * * 1,2,3,4,5',
      timezone: 'Asia/Dubai',
    });
    // The Chief of Staff off: no brief is due, none is missed.
    await rawDb(db)
      .update(schema.tenantCrew)
      .set({ mode: 'off' })
      .where(eq(schema.tenantCrew.tenantId, tenant!.id));
    const off = await opsAlertsRepo.alertSnapshot(asSystem(db), monday, DEFAULT_OPS_THRESHOLDS);
    expect(off.tenants.find((t) => t.id === tenant!.id)!.briefSchedule).toBeNull();
  });

  it('keeps the alert unsent and retries when the operator address is not configured', async () => {
    const [tenant] = await rawDb(db)
      .insert(schema.tenants)
      .values({
        name: `Alerts ${newTraceId().slice(-6)}`,
        slug: `alerts-${newTraceId().slice(-8).toLowerCase()}`,
        refPrefix: 'ALU',
        aiConfig: { monthlyBudgetUsd: 1 },
      })
      .returning({ id: schema.tenants.id, name: schema.tenants.name });
    await rawDb(db).insert(schema.aiCalls).values({
      tenantId: tenant!.id,
      promptKey: 'message.classify',
      promptVersion: 1,
      provider: 'gemini',
      model: 'm',
      tier: 'fast',
      costUsd: 5,
      schemaValid: true,
      traceId: newTraceId(),
    });
    const job = alertsCheckJob({
      system: () => asSystem(db),
      clock: fixedClock(new Date()),
      notifier: { notify: async () => Promise.reject(new Error('OPERATOR_ALERT_EMAIL is not configured')) },
      thresholds: DEFAULT_OPS_THRESHOLDS,
      appUrl: 'https://marsa.test',
      log,
    });
    await expect(job()).resolves.toBeUndefined();
    expect(await opsAlertsRepo.getAlert(asSystem(db), `ai.budget:${tenant!.id}`)).toMatchObject({
      active: true,
      lastNotifiedAt: null,
    });
    // Cleared before the operator ever received it: no "Resolved" message either.
    await rawDb(db)
      .update(schema.tenants)
      .set({ aiConfig: { monthlyBudgetUsd: 1000 } })
      .where(eq(schema.tenants.id, tenant!.id));
    const sent: InternalMessage[] = [];
    await alertsCheckJob({
      system: () => asSystem(db),
      clock: fixedClock(new Date()),
      notifier: { notify: async (m) => (sent.push(m), { emailed: [], notified: [] }) },
      thresholds: DEFAULT_OPS_THRESHOLDS,
      appUrl: 'https://marsa.test',
      log,
    })();
    expect(sent.filter((m) => m.title.includes('Resolved') && m.title.includes(tenant!.name))).toEqual([]);
    expect(await opsAlertsRepo.getAlert(asSystem(db), `ai.budget:${tenant!.id}`)).toMatchObject({
      active: false,
    });
  });
});
