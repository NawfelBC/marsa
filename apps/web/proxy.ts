import { acceptTraceId } from '@marsa/core/trace';
import NextAuth from 'next-auth';
import { NextResponse } from 'next/server';
import { authConfig } from './auth.config';
import { isActionFollowUp } from './lib/action-follow-up';
import { containerAppHosts, hostKind, routeByHost } from './lib/host-routing';
import { logRequest } from './lib/request-log';
import { contentSecurityPolicy, originOf, POSTHOG_INGEST_ORIGIN } from './lib/security-headers';

export const TRACE_COOKIE = 'mr_trace';

const { auth } = NextAuth(authConfig);

// Runs before every page and API request:
// - logs it (lib/request-log.ts);
// - routes by host when MARKETING_URL is set (lib/host-routing.ts): the marketing site, www, the app;
// - marks every response of the app host (and of a single-host server) noindex;
// - assigns the traceId (07 §1.2) and the mr_trace cookie for the client error reference (B10);
// - refreshes the sliding session (Auth.js re-issues the cookie when the JWT callback touches it);
// - sets the per-request content security policy and its nonce;
// - sends signed-out visitors of /app and /ops to the sign-in page. The full per-request user check
//   (active, role, tenant, session version) happens on the server in lib/session.ts.
export const proxy = auth((request) => {
  const traceId = acceptTraceId(request.headers.get('x-trace-id'));
  const { pathname, search } = request.nextUrl;
  logRequest(request, pathname);
  // Next's own trailing-slash redirect is off for PostHog's /ingest (next.config.ts); keep it elsewhere.
  if (pathname.length > 1 && pathname.endsWith('/')) {
    // A plain URL (a NextURL would put the slash back) on the host the visitor asked for: behind
    // Azure's ingress nextUrl's origin is the app host, which would send usemarsa.com/x/ to the app.
    const proto = request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(/:$/, '');
    const host =
      request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
    const target = new URL(`${pathname.replace(/\/+$/, '') || '/'}${search}`, `${proto}://${host}`);
    return NextResponse.redirect(target, 308);
  }
  const hostInput = {
    host: request.headers.get('host'),
    appUrl: process.env.APP_URL ?? request.nextUrl.origin,
    marketingUrl: process.env.MARKETING_URL,
    extraAppHosts: containerAppHosts(process.env),
  };
  const byHost = routeByHost({ ...hostInput, pathname, search });
  if (byHost.kind === 'redirect') return NextResponse.redirect(byHost.location, byHost.status);
  const protectedPath =
    pathname === '/app' ||
    pathname.startsWith('/app/') ||
    pathname === '/ops' ||
    pathname.startsWith('/ops/');

  // A strict CSP with this request's nonce (10-testing §6.4): Next.js reads it from the request headers
  // and puts the nonce on its own scripts.
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy({
    addin: pathname === '/addin' || pathname.startsWith('/addin/'),
    dev: process.env.NODE_ENV !== 'production',
    nonce,
    imageOrigin: originOf(process.env.SITE_FOUNDER_PHOTO_URL),
    connectOrigin: hostKind(hostInput) === 'marketing' ? POSTHOG_INGEST_ORIGIN : null,
  });

  let response: NextResponse;
  if (protectedPath && !request.auth && isActionFollowUp(request.method, request.headers)) {
    // Not a redirect: Next follows it and would show the sign-in page under this URL (lib/action-follow-up.ts).
    // A plain 401 makes Next load the URL as a new page in the browser, where the redirect below sends a
    // really signed-out visitor to the sign-in page.
    response = new NextResponse('Unauthorized', {
      status: 401,
      headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
    });
  } else if (protectedPath && !request.auth) {
    const login = new URL('/login', request.nextUrl);
    login.searchParams.set('next', `${pathname}${search}`);
    response = NextResponse.redirect(login);
  } else {
    const headers = new Headers(request.headers);
    headers.set('x-trace-id', traceId);
    // Server actions post to the page URL; the request log records it (lib/request-context.ts).
    headers.set('x-marsa-path', pathname);
    headers.set('x-nonce', nonce);
    headers.set('content-security-policy', csp);
    response = NextResponse.next({ request: { headers } });
  }
  response.headers.set('content-security-policy', csp);
  response.headers.set('x-trace-id', traceId);
  // The app is never indexed, whatever the page (B94); only the marketing host may be.
  if (hostKind(hostInput) !== 'marketing') response.headers.set('x-robots-tag', 'noindex, nofollow');
  response.cookies.set(TRACE_COOKIE, traceId, {
    path: '/',
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    httpOnly: false,
    maxAge: 60 * 60,
  });
  return response;
});

// PostHog's /ingest is a plain rewrite (next.config.ts): no session, trace or CSP needed.
// Files (/api/files) set their own headers: a document is shown framed by Marsa's own pages (the
// document viewer, 02 §2.6) under a policy for documents, not for pages.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|fonts/|api/files/|ingest/).*)'],
};
