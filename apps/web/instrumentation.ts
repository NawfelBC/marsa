import type { Instrumentation } from 'next';

// Runs once when the server starts. Node-only work lives in instrumentation-node.ts so the Edge bundle
// never includes it.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}

// Every server error is logged with the request's traceId and Next's digest, so the MR- reference a
// user reports leads to the full error (07-observability §1.3). error_events persistence arrives in M3.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { logRequestError } = await import('./instrumentation-node');
  logRequestError(err, request, context);
};
