import { canManageTeam } from '@marsa/core/roles';
import { signInUrl } from '@marsa/integrations';
import { NextResponse, type NextRequest } from 'next/server';
import { CONSENT_COOKIE, newConsentState } from '@/lib/consent';
import { tracedRoute } from '@/lib/request-context';
import { clock, env } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// "Connect Microsoft 365" (Settings › Connections, B52), step 1: the owner signs in with Microsoft, which
// proves which directory their company is. Step 2 (the callback) asks that directory's administrator to
// grant Marsa read and send access.

export const dynamic = 'force-dynamic';

export const GET = tracedRoute(async (request: NextRequest) => {
  const { user, scope } = await requireAppUser('/app/settings/connections');
  const back = new URL('/app/settings/connections', request.nextUrl);
  if (!canManageTeam(user)) {
    back.searchParams.set('error', 'owner_only');
    return NextResponse.redirect(back);
  }
  const { MS_CLIENT_ID, MS_CLIENT_SECRET, APP_URL, AUTH_SECRET, APP_ENV } = env();
  if (!MS_CLIENT_ID || !MS_CLIENT_SECRET) {
    back.searchParams.set('error', 'not_configured');
    return NextResponse.redirect(back);
  }
  const state = newConsentState(
    AUTH_SECRET,
    { stage: 'signin', tenantId: scope.tenantId, userId: user.id },
    clock.now(),
  );
  const redirectUri = new URL('/api/connect/microsoft/callback', APP_URL).toString();
  const response = NextResponse.redirect(
    signInUrl({ clientId: MS_CLIENT_ID, redirectUri, state: state.nonce, nonce: state.nonce }),
  );
  response.cookies.set(CONSENT_COOKIE, state.cookie, {
    httpOnly: true,
    sameSite: 'lax',
    secure: APP_ENV === 'production',
    path: '/api/connect/microsoft',
    maxAge: 15 * 60,
  });
  return response;
});
