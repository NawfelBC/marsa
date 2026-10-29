import 'server-only';
import { isRoleInPackage } from '@marsa/core/crew';
import { searchRepo, shipmentViewsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import { businessNow } from '@/lib/server';
import { searchItems, type SearchItem } from './items';

/** One search for the palette and the results page alike, each shipment with its list state. */
export async function runSearch(scope: TenantDb, q: string, limit?: number): Promise<SearchItem[]> {
  const [tenant, results, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    searchRepo.search(scope, q, limit === undefined ? {} : { limit }),
    businessNow(scope),
  ]);
  const shipmentStates = await shipmentViewsRepo.statesOf(
    scope,
    results.shipments.map((s) => s.id),
    { now, timeZone: tenant.timezone },
  );
  return searchItems(results, { quotes: isRoleInPackage('pricing_officer', tenant.package), shipmentStates });
}
