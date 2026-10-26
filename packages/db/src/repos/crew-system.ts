import type { CrewRoleKey } from '@marsa/core/crew';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { auditLog, tenantCrew, tenants } from '../schema';

// Scheduled crew work across tenants (the hourly requirements scan, the morning brief): the tenants
// where a crew member is hired and not switched off.

/** A demo tenant whose crew is paused (09 §3.4) is skipped by the scheduled scans as its jobs are held. */
const notPausedDemo = sql`not (${tenants.isDemo} and coalesce((
  select a.action = 'demo.crew_paused' from audit_log a
  where a.tenant_id = ${tenants.id} and a.action in ('demo.crew_paused', 'demo.crew_resumed')
  order by a.created_at desc limit 1), false))`;

export async function crewTenants(
  system: SystemDb,
  roleKey: CrewRoleKey,
): Promise<Array<{ tenantId: string; timezone: string }>> {
  // cross-tenant: a scheduled job visits every tenant whose crew member works.
  return unwrap(system)
    .select({ tenantId: tenants.id, timezone: tenants.timezone })
    .from(tenants)
    .innerJoin(tenantCrew, eq(tenantCrew.tenantId, tenants.id))
    .where(
      and(
        eq(tenantCrew.roleKey, roleKey),
        eq(tenantCrew.enabled, true),
        ne(tenantCrew.mode, 'off'),
        notPausedDemo,
      ),
    );
}

/** Every tenant where at least one crew member works (the nightly memory pass is for the whole crew). */
export async function activeTenants(
  system: SystemDb,
): Promise<Array<{ tenantId: string; timezone: string }>> {
  // cross-tenant: a scheduled job visits every working tenant.
  return unwrap(system)
    .selectDistinct({ tenantId: tenants.id, timezone: tenants.timezone })
    .from(tenants)
    .innerJoin(tenantCrew, eq(tenantCrew.tenantId, tenants.id))
    .where(and(eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off'), notPausedDemo));
}

/**
 * "Pause crew" on a demo tenant (09 §3.4): the latest pause or resume row decides. The worker holds that
 * tenant's jobs while paused; other tenants are never paused this way.
 */
export async function demoCrewPaused(system: SystemDb, tenantId: string): Promise<boolean> {
  // cross-tenant: the worker asks for the tenant of the job it is about to run.
  const [row] = await unwrap(system)
    .select({ action: auditLog.action })
    .from(auditLog)
    .innerJoin(tenants, eq(tenants.id, auditLog.tenantId))
    .where(
      and(
        eq(auditLog.tenantId, tenantId),
        eq(tenants.isDemo, true),
        inArray(auditLog.action, ['demo.crew_paused', 'demo.crew_resumed']),
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(1);
  return row?.action === 'demo.crew_paused';
}
