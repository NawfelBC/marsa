// Runs once when the server starts. Node-only work lives in instrumentation-node.ts so the Edge bundle
// never includes it.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}
