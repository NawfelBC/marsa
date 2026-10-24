'use client';

import { Button, Card, ErrorState } from '@marsa/ui';

// Route error boundary: plain words, a retry, and the reference for support (07-observability §1.3).
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="m-page" style={{ display: 'grid', placeItems: 'center' }}>
      <Card style={{ maxWidth: 480, width: '100%' }}>
        <ErrorState
          title="Something went wrong"
          traceCode={error.digest}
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
