import 'server-only';
import { asSystem, demoAdminRepo, forTenant, systemContext, tenantsRepo, type TenantDb } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { verifyKioskToken } from './kiosk-token-core';
import { clock, db, env } from './server';

/** Kiosk links are signed apart from sessions and add-in tokens: one cannot stand in for another. */
export function kioskSecret(): string {
  return `kiosk:${env().AUTH_SECRET}`;
}

/**
 * The demo tenant a kiosk link opens, or null when the link is forged, expired, revoked, made by an
 * operator no longer active, or not for a demo tenant.
 */
export async function kioskScope(token: unknown): Promise<TenantDb | null> {
  if (typeof token !== 'string' || token.length > 1000) return null;
  const verified = verifyKioskToken(token, kioskSecret(), clock.now().getTime());
  if (!verified.ok) return null;
  const valid = await demoAdminRepo.kioskLinkValid(asSystem(db(), currentTraceId()), {
    tenantId: verified.claims.tenantId,
    operatorId: verified.claims.operatorId,
    // Whole seconds: a revocation in the same second as the link ends it.
    issuedAt: new Date(verified.claims.iat * 1000),
  });
  if (!valid) return null;
  const scope = forTenant(db(), systemContext(verified.claims.tenantId, currentTraceId()));
  const tenant = await tenantsRepo.getTenant(scope).catch(() => null);
  return tenant?.isDemo ? scope : null;
}
