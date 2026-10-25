import { canManageTeam } from '@marsa/core/roles';
import { adminConsentUrl } from '@marsa/integrations';
import { NextResponse, type NextRequest } from 'next/server';
import { CONSENT_COOKIE, newConsentState } from '@/lib/consent';
import { tracedRoute } from '@/lib/request-context';
import { clock, env } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// "Connect Microsoft 365" (Settings › Connections, B50): the owner is sent to Microsoft, where their
// administrator grants Marsa read and send access to the company's mailboxes.

export const dynamic = 'force-dynamic';

export const GET = tracedRoute(async (request: NextRequest) => {
  const { user, scope } = await requireAppUser('/app/settings/connections');
  const back = new URL('/app/settings/connections', request.nextUrl);
  if (!canManageTeam(user)) {
    back.searchParams.set('error', 'owner_only');
    return NextResponse.redirect(back);
  }
  const { MS_CLIENT_ID, APP_URL, AUTH_SECRET, APP_ENV } = env();
  if (!MS_CLIENT_ID) {
    back.searchParams.set('error', 'not_configured');
    return NextResponse.redirect(back);
  }
  const state = newConsentState(AUTH_SECRET, { tenantId: scope.tenantId, userId: user.id }, clock.now());
  const redirectUri = new URL('/api/connect/microsoft/callback', APP_URL).toString();
  const response = NextResponse.redirect(
    adminConsentUrl({ clientId: MS_CLIENT_ID, redirectUri, state: state.nonce }),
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
