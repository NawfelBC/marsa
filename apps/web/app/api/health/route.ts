// Liveness probe (07-observability §6): process is up; no dependency checks.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({
    status: 'ok',
    service: 'web',
    version: process.env.MARSA_VERSION ?? '0.0.0',
    commit: process.env.MARSA_COMMIT ?? 'unknown',
  });
}
