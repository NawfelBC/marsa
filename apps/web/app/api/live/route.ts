import { openLiveStream } from '@marsa/db/live-listener';
import { currentTraceId } from '@marsa/observability';
import type { NextRequest } from 'next/server';
import { liveListener } from '@/lib/live-hub';
import { withRequestContext } from '@/lib/request-context';
import { getCurrentUser, scopeFor } from '@/lib/session';

// The crew's live stream (FEATURES-WOW §0.1): server-sent events for the signed-in user's tenant only.
// A first connection starts after the id the page was rendered at (`?after=`); the browser's automatic
// reconnect sends Last-Event-ID and gets what it missed, with a short overlap the client de-duplicates.

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function parseId(value: string | null): number | null {
  if (!value || !/^\d{1,15}$/.test(value)) return null;
  return Number(value);
}

export function GET(request: NextRequest) {
  return withRequestContext(async () => {
    const user = await getCurrentUser();
    if (!user || !user.tenantId || user.role === 'operator')
      return new Response('Not signed in', { status: 401, headers: { 'cache-control': 'no-store' } });
    const scope = await scopeFor(user);
    const resume = parseId(request.headers.get('last-event-id'));
    const after = resume ?? parseId(request.nextUrl.searchParams.get('after')) ?? 0;
    const stream = openLiveStream(scope, liveListener(), {
      after,
      signal: request.signal,
      traceId: currentTraceId(),
      ...(resume !== null ? { overlap: 50 } : {}),
    });
    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        connection: 'keep-alive',
        // Proxies must not buffer the stream.
        'x-accel-buffering': 'no',
      },
    });
  });
}
