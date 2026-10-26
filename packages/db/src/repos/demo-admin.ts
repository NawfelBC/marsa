import { anchorNow, type Anchor } from '@marsa/core/anchor';
import { addDays, localDateString, localParts } from '@marsa/core/time';
import { DEMO_TENANT } from '@marsa/fixtures';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type pg from 'pg';
import type { DbHandle } from '../client';
import { unwrap, type OperatorDb } from '../scope';
import { auditLog, tenants } from '../schema';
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
