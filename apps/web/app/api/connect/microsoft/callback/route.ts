import { canManageTeam } from '@marsa/core/roles';
import { mailSyncRepo } from '@marsa/db';
import { adminConsentUrl, GraphTokenProvider, redeemSignIn, verifiedDomains } from '@marsa/integrations';
import { NextResponse, type NextRequest } from 'next/server';
import { CONSENT_COOKIE, newConsentState, readConsentState } from '@/lib/consent';
import { tracedRoute } from '@/lib/request-context';
import { businessNow, clock, env, logger } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Microsoft returns here twice (B52):
// 1. after the sign-in, with a `code`: redeemed at Microsoft's token endpoint, its id token proves the
//    directory (`tid`). Never a directory id from the URL.
// 2. after the administrator's consent for that directory, with `tenant` and `admin_consent=True`: the
//    returned directory must be the one the sign-in proved. The directory's verified domains are then
//    read with an app token, and the connection is stored (one tenant per directory).

export const dynamic = 'force-dynamic';

export const GET = tracedRoute(async (request: NextRequest) => {
  const { user, scope } = await requireAppUser('/app/settings/connections');
  const back = new URL('/app/settings/connections', request.nextUrl);
  const q = request.nextUrl.searchParams;
  const { MS_CLIENT_ID, MS_CLIENT_SECRET, APP_URL, AUTH_SECRET, APP_ENV } = env();
  const redirectUri = new URL('/api/connect/microsoft/callback', APP_URL).toString();
  const done = (error: string | null) => {
    if (error) back.searchParams.set('error', error);
    else back.searchParams.set('connected', 'microsoft');
    const response = NextResponse.redirect(back);
    response.cookies.delete({ name: CONSENT_COOKIE, path: '/api/connect/microsoft' });
    return response;
  };
  if (!canManageTeam(user)) return done('owner_only');
  const who = { tenantId: scope.tenantId, userId: user.id };
  const state = readConsentState(
    AUTH_SECRET,
    request.cookies.get(CONSENT_COOKIE)?.value,
    q.get('state'),
    who,
    clock.now(),
  );
  if (!state) return done('state');
  if (!MS_CLIENT_ID || !MS_CLIENT_SECRET) return done('not_configured');
  if (q.get('error')) {
    logger().warn({ event: 'connect.microsoft.declined', stage: state.stage, error: q.get('error') });
    return done('declined');
  }
  const creds = { clientId: MS_CLIENT_ID, clientSecret: MS_CLIENT_SECRET };

  if (state.stage === 'signin') {
    const code = q.get('code');
    if (!code) return done('declined');
    let directoryId: string;
    try {
      ({ directoryId } = await redeemSignIn(creds, {
        code,
        redirectUri,
        nonce: state.nonce,
        now: clock.now(),
      }));
    } catch (err) {
      logger().warn({ event: 'connect.microsoft.signin_failed', err });
      return done('signin');
    }
    const next = newConsentState(AUTH_SECRET, { stage: 'consent', ...who, directoryId }, clock.now());
    const response = NextResponse.redirect(
      adminConsentUrl({ clientId: MS_CLIENT_ID, redirectUri, state: next.nonce, directoryId }),
    );
    response.cookies.set(CONSENT_COOKIE, next.cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: APP_ENV === 'production',
      path: '/api/connect/microsoft',
      maxAge: 15 * 60,
    });
    return response;
  }

  // Consent step: the returned directory must be the one the sign-in proved.
  if (
    q.get('admin_consent')?.toLowerCase() !== 'true' ||
    q.get('tenant')?.toLowerCase() !== state.directoryId
  ) {
    return done('declined');
  }
  let domains: string[] = [];
  try {
    domains = await verifiedDomains(await new GraphTokenProvider(creds).token(state.directoryId!));
  } catch (err) {
    // Consent can take a minute to apply; the owner reconnects to read the domains.
    logger().warn({ event: 'connect.microsoft.domains_failed', err });
  }
  const result = await mailSyncRepo.connectMicrosoft(scope, {
    directoryId: state.directoryId!,
    displayName: 'Microsoft 365',
    verifiedDomains: domains,
    at: await businessNow(scope),
  });
  if (!result.ok) return done('taken');
  return done(domains.length ? null : 'domains');
});
