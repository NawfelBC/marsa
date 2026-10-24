import { acceptTraceId } from '@marsa/core/trace';
import { NextResponse, type NextRequest } from 'next/server';

export const TRACE_COOKIE = 'mr_trace';

// Every request gets a traceId (07-observability §1.2): our own client code may pass a valid one in
// `x-trace-id`; otherwise a new ULID is created. It is forwarded to the app and returned to the browser.
// The same id goes into a short-lived, non-sensitive cookie so the client error boundary can show the
// `MR-XXXX-XXXX` reference of the request that failed (07-observability §1.3).
export function proxy(request: NextRequest) {
  const traceId = acceptTraceId(request.headers.get('x-trace-id'));
  const headers = new Headers(request.headers);
  headers.set('x-trace-id', traceId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('x-trace-id', traceId);
  response.cookies.set(TRACE_COOKIE, traceId, {
    path: '/',
    sameSite: 'lax',
    secure: request.nextUrl.protocol === 'https:',
    httpOnly: false,
    maxAge: 60 * 60,
  });
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|fonts/).*)'],
};
