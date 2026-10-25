import { and, eq, ne } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { tenantCrew, tenants } from '../schema';

// Cross-tenant work of the Accounts Payable Officer: which tenants get the daily batch of clean invoices
// (D8) checked every quarter of an hour.

export async function payablesTenants(
  system: SystemDb,
): Promise<Array<{ tenantId: string; timezone: string }>> {
  // cross-tenant: the batch job visits every tenant whose Accounts Payable Officer works.
  return unwrap(system)
    .select({ tenantId: tenants.id, timezone: tenants.timezone })
    .from(tenants)
    .innerJoin(tenantCrew, eq(tenantCrew.tenantId, tenants.id))
    .where(
      and(
        eq(tenantCrew.roleKey, 'accounts_payable_officer'),
        eq(tenantCrew.enabled, true),
        ne(tenantCrew.mode, 'off'),
      ),
    );
}
