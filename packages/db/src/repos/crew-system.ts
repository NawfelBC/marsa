import type { CrewRoleKey } from '@marsa/core/crew';
import { and, eq, ne } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { tenantCrew, tenants } from '../schema';

// Scheduled crew work across tenants (the hourly requirements scan, the morning brief): the tenants
// where a crew member is hired and not switched off.

export async function crewTenants(
  system: SystemDb,
  roleKey: CrewRoleKey,
): Promise<Array<{ tenantId: string; timezone: string }>> {
  // cross-tenant: a scheduled job visits every tenant whose crew member works.
  return unwrap(system)
    .select({ tenantId: tenants.id, timezone: tenants.timezone })
    .from(tenants)
    .innerJoin(tenantCrew, eq(tenantCrew.tenantId, tenants.id))
    .where(and(eq(tenantCrew.roleKey, roleKey), eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off')));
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
    .where(and(eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off')));
}
