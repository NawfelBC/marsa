import { tenantsRepo } from '@marsa/db';
import { loadIncoming } from '@/app/app/live/incoming-load';
import { withRequestContext } from '@/lib/request-context';
import { businessNow, clock } from '@/lib/server';
import { getCurrentUser, scopeFor } from '@/lib/session';

// The "Incoming" cards (B280) for the signed-in user's tenant, re-read when the live stream says
// something happened. Labels are built by code (`@marsa/core/incoming`).

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET() {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId || user.role === 'operator')
      return new Response('Not signed in', { status: 401, headers: { 'cache-control': 'no-store' } });
    const scope = await scopeFor(user);
    const tenant = await tenantsRepo.getTenant(scope);
    const cards = await loadIncoming(scope, {
      realNow: clock.now(),
      businessNow: await businessNow(scope),
      timeZone: tenant.timezone,
    });
    return Response.json({ cards }, { headers: { 'cache-control': 'no-store' } });
  });
}
