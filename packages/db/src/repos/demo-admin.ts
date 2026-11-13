import { anchorNow, type Anchor } from '@marsa/core/anchor';
import { addDays, localDateString, localParts } from '@marsa/core/time';
import { DEMO_TENANT } from '@marsa/fixtures';
import { and, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import type pg from 'pg';
import type { DbHandle } from '../client';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { writeOperatorAudit } from './ops';
import { aiCalls, auditLog, connections, jobEvents, messages, tenants, users } from '../schema';
import { forgetRejectionsFor } from './forwarding';
import { seedDemo, shiftDemoTenant } from '../seed';
import { verifyDemoSeed } from '../seed/verify';

// The operator's demo controls (09 §3.1–3.2): reset the demo tenant to its canonical state, move its dates
// to today, and check the canonical values. Operator handles only; demo tenants only.

/** The canonical demo tenant (the one the seed builds), or null before the first seed. */
export async function canonicalDemoTenant(op: OperatorDb): Promise<{ id: string; timezone: string } | null> {
  // cross-tenant: the operator console addresses the demo tenant by its fixed slug.
  const [row] = await unwrap(op)
    .select({ id: tenants.id, timezone: tenants.timezone })
    .from(tenants)
    .where(and(eq(tenants.slug, DEMO_TENANT.slug), eq(tenants.isDemo, true)))
    .limit(1);
  return row ?? null;
}

/** Wipes and re-seeds the canonical demo tenant at the anchor (under a minute: about 5 s locally). */
export async function resetDemo(
  op: OperatorDb,
  input: { anchor: Anchor; password: string; seed?: number; operatorEmail?: string },
) {
  // cross-tenant: the seed replaces the demo tenant's rows only (deleteTenantData refuses other tenants).
  const result = await seedDemo(unwrap(op), {
    anchor: input.anchor,
    password: input.password,
    keepOperatorPassword: true,
    ...(input.seed !== undefined ? { seed: input.seed } : {}),
    ...(input.operatorEmail ? { operatorEmail: input.operatorEmail } : {}),
  });
  await dropQueuedJobs(op, result.tenantId);
  // B282: the guests refused at the demo address go with the guests' emails.
  // cross-tenant: the demo tenant's own forwarding alias, just re-created by the seed.
  const aliases = await unwrap(op)
    .select({ config: connections.config })
    .from(connections)
    .where(and(eq(connections.tenantId, result.tenantId), eq(connections.kind, 'forwarding')));
  for (const a of aliases) {
    const address = (a.config as { address?: unknown }).address;
    if (typeof address === 'string') await forgetRejectionsFor(op, address);
  }
  return result;
}

/**
 * Jobs still waiting for the demo tenant (held by a pause, a rate deadline, a retry) belong to the data
 * the reset replaced: they would run against the fresh demo and change its canonical numbers.
 */
async function dropQueuedJobs(op: OperatorDb, tenantId: string): Promise<void> {
  // cross-tenant: the queue's waiting jobs of the one demo tenant just reset.
  const queue = await unwrap(op).execute<{ exists: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as exists`,
  );
  if (!queue.rows[0]?.exists) return;
  // cross-tenant: the same tenant's waiting jobs.
  await unwrap(op).execute(
    sql`delete from pgboss.job where data->>'tenantId' = ${tenantId} and state in ('created', 'retry')`,
  );
}

/** The demo clock of a tenant: its last anchor and when it was set (null outside demo tenants). */
export async function lastAnchor(op: OperatorDb, tenantId: string) {
  // cross-tenant: one demo tenant's anchor row, for the operator.
  const [row] = await unwrap(op)
    .select({ details: auditLog.details, at: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), inArray(auditLog.action, ['demo.seeded', 'demo.shifted'])))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  const anchor = row?.details.anchor as Anchor | undefined;
  return row && anchor ? { anchor, at: row.at } : null;
}

/**
 * "Make it today": the demo tenant's data moves so that its anchor is real now (timestamps by the exact
 * gap, dates by the days between), and the demo clock returns to real time. Returns null when the
 * tenant is not a demo tenant or was never seeded.
 */
export async function shiftDemoToToday(op: OperatorDb, input: { tenantId: string; realNow: Date }) {
  // cross-tenant: the operator moves one demo tenant (shiftDemoTenant refuses others).
  const [tenant] = await unwrap(op)
    .select({ isDemo: tenants.isDemo, timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  const last = tenant?.isDemo ? await lastAnchor(op, input.tenantId) : null;
  if (!tenant || !last) return null;
  // The data's "now" is its anchor: it moves to real now, whatever time passed since the seed (a quote
  // seeded "4 min ago" reads "4 min ago" again).
  const dataNow = anchorNow(last.anchor);
  const deltaMs = input.realNow.getTime() - dataNow.getTime();
  const tz = tenant.timezone;
  const from = last.anchor.date;
  const to = localDateString(input.realNow, tz);
  let deltaDays = 0;
  while (addDays(from, deltaDays) < to) deltaDays += 1;
  while (addDays(from, deltaDays) > to) deltaDays -= 1;
  const p = localParts(input.realNow, tz);
  const anchor: Anchor = {
    date: to,
    time: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
    timeZone: tz,
  };
  const result = await shiftDemoTenant(unwrap(op), {
    tenantId: input.tenantId,
    deltaMs,
    deltaDays,
    anchor,
    traceId: op.traceId,
    operatorId: op.operatorId,
    at: input.realNow,
  });
  return { ...result, deltaMs, deltaDays, anchor };
}

/** The canonical values (pnpm seed:verify) for the demo tenant, as the operator sees them after a reset. */
export async function verifyDemo(op: OperatorDb) {
  const handle: DbHandle = { db: unwrap(op), pool: undefined as unknown as pg.Pool, close: async () => {} };
  return verifyDemoSeed(handle);
}

/** One click on a demo scenario (09 §3.3): which scenario, which run, which step, on which trace. */
export interface ScenarioRunRow {
  /** The audit row (ties between two clicks in the same instant are broken on it). */
  id: string;
  runId: string;
  key: string;
  step: number;
  traceId: string;
  messageId: string | null;
  at: Date;
}

/** The latest scenario clicks on a demo tenant, newest first. */
export async function scenarioRuns(op: OperatorDb, tenantId: string, limit = 60): Promise<ScenarioRunRow[]> {
  // cross-tenant: one demo tenant's scenario rows, for the operator.
  const rows = await unwrap(op)
    .select({ id: auditLog.id, details: auditLog.details, traceId: auditLog.traceId, at: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, 'demo.scenario')))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
  return rows.flatMap((r) => {
    const d = r.details as { runId?: unknown; key?: unknown; step?: unknown; messageId?: unknown };
    if (typeof d.runId !== 'string' || typeof d.key !== 'string') return [];
    return [
      {
        id: r.id,
        runId: d.runId,
        key: d.key,
        step: typeof d.step === 'number' ? d.step : 1,
        traceId: r.traceId,
        messageId: typeof d.messageId === 'string' ? d.messageId : null,
        at: r.at,
      },
    ];
  });
}

/**
 * What the crew did on the given traces: audit actions, jobs that failed for good (or hit a missing
 * offline recording), the messages' states.
 */
export async function scenarioProgress(
  op: OperatorDb,
  tenantId: string,
  input: { traceIds: string[]; messageIds: string[] },
) {
  if (input.traceIds.length === 0) return { actions: [], failures: [], messages: [] };
  const d = unwrap(op);
  const [actions, failedJobs, notRecorded, stored] = await Promise.all([
    // cross-tenant: one demo tenant's audit rows on the scenario traces, for the operator.
    d
      .select({ traceId: auditLog.traceId, action: auditLog.action, at: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.tenantId, tenantId),
          inArray(auditLog.traceId, input.traceIds),
          ne(auditLog.action, 'demo.scenario'),
        ),
      ),
    // cross-tenant: the same tenant's failed jobs on those traces.
    d
      .select({
        traceId: jobEvents.traceId,
        jobName: jobEvents.jobName,
        error: jobEvents.error,
        at: jobEvents.createdAt,
      })
      .from(jobEvents)
      .where(
        and(
          eq(jobEvents.tenantId, tenantId),
          inArray(jobEvents.traceId, input.traceIds),
          // A missing offline recording fails loudly at its first attempt (09 §3.5), not after the retries.
          or(
            eq(jobEvents.status, 'failed'),
            and(eq(jobEvents.status, 'retrying'), ilike(jobEvents.error, 'No recording for%')),
          ),
        ),
      ),
    // cross-tenant: the same tenant's AI calls with no offline recording whose caller went on with its
    // written fallback, so the job did not fail but the scenario still shows "not recorded".
    d
      .select({
        traceId: aiCalls.traceId,
        jobName: aiCalls.promptKey,
        error: aiCalls.errorMessage,
        at: aiCalls.createdAt,
      })
      .from(aiCalls)
      .where(
        and(
          eq(aiCalls.tenantId, tenantId),
          inArray(aiCalls.traceId, input.traceIds),
          ilike(aiCalls.errorMessage, 'No recording for%'),
        ),
      ),
    input.messageIds.length
      ? // cross-tenant: the injected messages of that tenant.
        d
          .select({ id: messages.id, status: messages.status })
          .from(messages)
          .where(and(eq(messages.tenantId, tenantId), inArray(messages.id, input.messageIds)))
      : Promise.resolve([]),
  ]);
  return { actions, failures: [...failedJobs, ...notRecorded], messages: stored };
}

/**
 * Live or offline AI for a demo tenant (09 §3.5): `tenants.ai_config.offline`, audited. Demo tenants
 * only; returns false for any other tenant.
 */
export async function setAiOffline(op: OperatorDb, tenantId: string, offline: boolean): Promise<boolean> {
  // cross-tenant: the operator switches one demo tenant's AI mode.
  const rows = await unwrap(op)
    .update(tenants)
    .set({
      aiConfig: sql`coalesce(${tenants.aiConfig}, '{}'::jsonb) || ${JSON.stringify({ offline })}::jsonb`,
    })
    .where(and(eq(tenants.id, tenantId), eq(tenants.isDemo, true)))
    .returning({ id: tenants.id });
  if (!rows[0]) return false;
  await writeOperatorAudit(op, {
    tenantId,
    action: 'demo.ai_mode',
    summary: offline ? 'Demo AI switched to offline (recorded answers)' : 'Demo AI switched to live',
    details: { offline },
  });
  return true;
}

/**
 * How fast the demo's simulated suppliers answer (M15, B259): `tenants.ai_config.demoReplies`, audited.
 * Demo tenants only.
 */
export async function setDemoReplyPace(
  op: OperatorDb,
  tenantId: string,
  pace: 'normal' | 'fast' | 'off',
): Promise<boolean> {
  // cross-tenant: the operator sets one demo tenant's reply pace.
  const rows = await unwrap(op)
    .update(tenants)
    .set({
      aiConfig: sql`coalesce(${tenants.aiConfig}, '{}'::jsonb) || ${JSON.stringify({ demoReplies: pace })}::jsonb`,
    })
    .where(and(eq(tenants.id, tenantId), eq(tenants.isDemo, true)))
    .returning({ id: tenants.id });
  if (!rows[0]) return false;
  await writeOperatorAudit(op, {
    tenantId,
    action: 'demo.reply_pace',
    summary: `Demo supplier replies set to ${pace}`,
    details: { pace },
  });
  return true;
}

/** The demo tenants whose AI is offline, for the operator's "Offline demo mode" badge. */
export async function offlineDemoTenants(op: OperatorDb): Promise<string[]> {
  // cross-tenant: the operator's header badge looks at every demo tenant.
  const rows = await unwrap(op)
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.isDemo, true), sql`(${tenants.aiConfig} ->> 'offline') = 'true'`));
  return rows.map((r) => r.id);
}

/** The state of the demo controls that live in the audit trail: crew paused, outbox cleared since. */
export async function demoControlState(op: OperatorDb, tenantId: string) {
  // cross-tenant: one demo tenant's control rows, for the operator.
  const rows = await unwrap(op)
    .select({ action: auditLog.action, at: auditLog.createdAt })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.tenantId, tenantId),
        inArray(auditLog.action, ['demo.crew_paused', 'demo.crew_resumed', 'demo.outbox_cleared']),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(20);
  const pause = rows.find((r) => r.action !== 'demo.outbox_cleared');
  return {
    paused: pause?.action === 'demo.crew_paused',
    pausedSince: pause?.action === 'demo.crew_paused' ? pause.at : null,
    outboxClearedAt: rows.find((r) => r.action === 'demo.outbox_cleared')?.at ?? null,
  };
}

/** Pause or resume all the crew's work for a demo tenant (09 §3.4); false for other tenants. */
export async function setCrewPaused(op: OperatorDb, tenantId: string, paused: boolean): Promise<boolean> {
  if (!(await isDemoTenant(op, tenantId))) return false;
  await writeOperatorAudit(op, {
    tenantId,
    action: paused ? 'demo.crew_paused' : 'demo.crew_resumed',
    summary: paused ? 'Demo crew paused: jobs wait until resumed' : 'Demo crew resumed',
  });
  return true;
}

/** "Clear demo outbox" (09 §3.4): the outbox shows what is sent after this moment; nothing is deleted. */
export async function clearOutbox(op: OperatorDb, tenantId: string): Promise<boolean> {
  if (!(await isDemoTenant(op, tenantId))) return false;
  await writeOperatorAudit(op, { tenantId, action: 'demo.outbox_cleared', summary: 'Demo outbox cleared' });
  return true;
}

/**
 * "Advance time" (09 §3.4): the demo clock jumps to N hours after the data's anchor (or after the last
 * jump), whatever minutes have passed since, so the scans that run next see the same "now" every time and
 * their AI calls match the offline recordings (D21). The data and the anchor recordings are keyed on do
 * not move.
 */
export async function advanceDemoClock(
  op: OperatorDb,
  input: { tenantId: string; hours: number; realNow: Date },
) {
  // cross-tenant: the operator advances one demo tenant's clock.
  const [tenant] = await unwrap(op)
    .select({ isDemo: tenants.isDemo, timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, input.tenantId))
    .limit(1);
  if (!tenant?.isDemo || !Number.isInteger(input.hours) || input.hours < 1 || input.hours > 24 * 14)
    return null;
  // cross-tenant: the same tenant's latest clock row (seed, "Make it today" or an earlier jump).
  const [last] = await unwrap(op)
    .select({ details: auditLog.details })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.tenantId, input.tenantId),
        inArray(auditLog.action, ['demo.seeded', 'demo.shifted', 'demo.advanced']),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  // A demo company never seeded runs on real time: it advances from now.
  const from = last?.details.anchor as Anchor | undefined;
  const base = from ? anchorNow(from) : input.realNow;
  const target = new Date(base.getTime() + input.hours * 3_600_000);
  const p = localParts(target, tenant.timezone);
  const anchor: Anchor = {
    date: localDateString(target, tenant.timezone),
    time: `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`,
    timeZone: tenant.timezone,
  };
  // cross-tenant: the demo tenant's clock row, stamped with real time like the seed's.
  await unwrap(op)
    .insert(auditLog)
    .values({
      tenantId: input.tenantId,
      actorType: 'operator',
      actorUserId: op.operatorId,
      action: 'demo.advanced',
      summary: `Demo time advanced ${input.hours} h (${anchor.date} ${anchor.time})`,
      details: { anchor, hours: input.hours },
      traceId: op.traceId,
      createdAt: input.realNow,
    });
  return { anchor };
}

async function isDemoTenant(op: OperatorDb, tenantId: string): Promise<boolean> {
  // cross-tenant: is this one tenant a demo company.
  const [row] = await unwrap(op)
    .select({ isDemo: tenants.isDemo })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row?.isDemo === true;
}

/** "Revoke kiosk links" (09 §3.8): every kiosk link of the demo tenant issued before now stops working. */
export async function revokeKioskLinks(op: OperatorDb, tenantId: string): Promise<boolean> {
  if (!(await isDemoTenant(op, tenantId))) return false;
  await writeOperatorAudit(op, { tenantId, action: 'demo.kiosk_revoked', summary: 'Kiosk links revoked' });
  return true;
}

/**
 * A kiosk link still holds: its operator is active and no revocation came after it was issued. The page
 * and its typing check this on every request (the link itself is only signed).
 */
export async function kioskLinkValid(
  handle: SystemDb | OperatorDb,
  input: { tenantId: string; operatorId: string; issuedAt: Date },
): Promise<boolean> {
  // cross-tenant: the operator who made the link (operators have no tenant).
  const [operator] = await unwrap(handle)
    .select({ isActive: users.isActive, role: users.role })
    .from(users)
    .where(eq(users.id, input.operatorId))
    .limit(1);
  if (!operator?.isActive || operator.role !== 'operator') return false;
  // cross-tenant: the demo tenant's latest revocation.
  const [revoked] = await unwrap(handle)
    .select({ at: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, input.tenantId), eq(auditLog.action, 'demo.kiosk_revoked')))
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  return !revoked || revoked.at.getTime() < input.issuedAt.getTime();
}
