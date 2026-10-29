'use client';

import { traceShortCode, isUlid } from '@marsa/core/trace';
import { Button } from '@marsa/ui';
import { TriangleAlert } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { StatePage } from './_components/state-page';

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
    <StatePage
      alert
      icon={<TriangleAlert size={18} aria-hidden />}
      title="This page didn't load"
      traceCode={reference}
      actions={
        <>
          <Button variant="primary" size="sm" onClick={reset}>
            Retry
          </Button>
          <Button variant="ghost" size="sm" href="/">
            Back to Home
          </Button>
        </>
      }
    >
      Something went wrong on our side. Your data is safe. Try again, or send the trace code to your Marsa
      operator.
    </StatePage>
  );
}
