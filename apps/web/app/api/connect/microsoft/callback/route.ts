import { canManageTeam } from '@marsa/core/roles';
import { mailSyncRepo } from '@marsa/db';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { checkConsentState, CONSENT_COOKIE } from '@/lib/consent';
import { tracedRoute } from '@/lib/request-context';
import { businessNow, clock, env, logger } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Microsoft returns here after the administrator's decision (B50): `tenant` is the client's directory
// id, `admin_consent=True` on success, or `error` when it was declined. The state must match the cookie
// set by /start for this tenant and user.

export const dynamic = 'force-dynamic';

export const GET = tracedRoute(async (request: NextRequest) => {
  const { user, scope } = await requireAppUser('/app/settings/connections');
  const back = new URL('/app/settings/connections', request.nextUrl);
  const q = request.nextUrl.searchParams;
  const done = (error: string | null) => {
    if (error) back.searchParams.set('error', error);
    else back.searchParams.set('connected', 'microsoft');
    const response = NextResponse.redirect(back);
    response.cookies.delete({ name: CONSENT_COOKIE, path: '/api/connect/microsoft' });
    return response;
  };
  if (!canManageTeam(user)) return done('owner_only');
  const valid = checkConsentState(
    env().AUTH_SECRET,
    request.cookies.get(CONSENT_COOKIE)?.value,
    q.get('state'),
    { tenantId: scope.tenantId, userId: user.id },
    clock.now(),
  );
  if (!valid) return done('state');
  if (q.get('error')) {
    logger().warn({ event: 'connect.microsoft.declined', error: q.get('error') });
    return done('declined');
  }
  const directory = z.uuid().safeParse(q.get('tenant'));
  if (!directory.success || q.get('admin_consent')?.toLowerCase() !== 'true') return done('declined');
  await mailSyncRepo.connectMicrosoft(scope, {
    directoryId: directory.data,
    displayName: 'Microsoft 365',
    at: await businessNow(scope),
  });
  return done(null);
});
