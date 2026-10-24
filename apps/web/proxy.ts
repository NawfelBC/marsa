import { isUlid, newTraceId } from '@marsa/core/trace';
import { NextResponse, type NextRequest } from 'next/server';

// Every request gets a traceId (07-observability §1.2): our own client code may pass a valid one in
// `x-trace-id`; otherwise a new ULID is created. It is forwarded to the app and returned to the browser.
export function proxy(request: NextRequest) {
  const incoming = request.headers.get('x-trace-id');
  const traceId = incoming && isUlid(incoming) ? incoming : newTraceId();
  const headers = new Headers(request.headers);
  headers.set('x-trace-id', traceId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('x-trace-id', traceId);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|fonts/).*)'],
};
