import { anchorNow, type Anchor } from '@marsa/core/anchor';
import { addDays, localDateString, localParts } from '@marsa/core/time';
import { DEMO_TENANT } from '@marsa/fixtures';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type pg from 'pg';
import type { DbHandle } from '../client';
import { unwrap, type OperatorDb } from '../scope';
import { auditLog, jobEvents, messages, tenants } from '../schema';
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
export async function resetDemo(op: OperatorDb, input: { anchor: Anchor; password: string; seed?: number }) {
  // cross-tenant: the seed replaces the demo tenant's rows only (deleteTenantData refuses other tenants).
  return seedDemo(unwrap(op), {
    anchor: input.anchor,
    password: input.password,
    keepOperatorPassword: true,
    ...(input.seed !== undefined ? { seed: input.seed } : {}),
  });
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
    .select({ details: auditLog.details, traceId: auditLog.traceId, at: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.tenantId, tenantId), eq(auditLog.action, 'demo.scenario')))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
  return rows.flatMap((r) => {
    const d = r.details as { runId?: unknown; key?: unknown; step?: unknown; messageId?: unknown };
    if (typeof d.runId !== 'string' || typeof d.key !== 'string') return [];
    return [
      {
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

/** What the crew did on the given traces: audit actions, jobs that failed for good, the messages' states. */
export async function scenarioProgress(
  op: OperatorDb,
  tenantId: string,
  input: { traceIds: string[]; messageIds: string[] },
) {
  if (input.traceIds.length === 0) return { actions: [], failures: [], messages: [] };
  const d = unwrap(op);
  const [actions, failures, stored] = await Promise.all([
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
          eq(jobEvents.status, 'failed'),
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
  return { actions, failures, messages: stored };
}
