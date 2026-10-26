import 'server-only';
import { debugLoggingActive } from '@marsa/core/rules';
import { tenantsRepo, type TenantDb } from '@marsa/db';

// Whether the operator is debugging this tenant (07 §2.2): its requests then write debug log lines.
// Looked up at most once a minute per tenant, so a request pays nothing most of the time.

const TTL_MS = 60_000;
const seen = new Map<string, { on: boolean; at: number }>();

export async function tenantDebugging(scope: TenantDb): Promise<boolean> {
  const hit = seen.get(scope.tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.on;
  const on = debugLoggingActive(await tenantsRepo.getRules(scope), new Date());
  seen.set(scope.tenantId, { on, at: Date.now() });
  return on;
}
