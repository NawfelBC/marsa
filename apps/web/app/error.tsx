'use client';

import { traceShortCode, isUlid } from '@marsa/core/trace';
import { Button, Card, ErrorState } from '@marsa/ui/legacy';
import { useSyncExternalStore } from 'react';

const TRACE_COOKIE = 'mr_trace';

const subscribeNever = () => () => {};

function traceReferenceFromCookie(): string | undefined {
  const match = document.cookie.match(new RegExp(`(?:^|; )${TRACE_COOKIE}=([^;]+)`));
  const id = match?.[1];
  return id && isUlid(id) ? traceShortCode(id) : undefined;
}

// Route error boundary: plain words, a retry, and the MR- reference of the failed request so the operator
// can open its trace (07-observability §1.3). The server logs the same traceId with the error digest.
export default function RouteError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // The cookie is external state: read it on the client, nothing on the server.
  const reference = useSyncExternalStore(subscribeNever, traceReferenceFromCookie, () => undefined);
  return (
    <main className="m-page" style={{ display: 'grid', placeItems: 'center' }}>
      <Card style={{ maxWidth: 480, width: '100%' }}>
        <ErrorState
          title="Something went wrong"
          traceCode={reference}
          action={
            <Button variant="secondary" onClick={reset}>
              Try again
            </Button>
          }
        >
          Your Marsa operator has been notified.
        </ErrorState>
      </Card>
    </main>
  );
}
