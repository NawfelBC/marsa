import { asSystem, databaseReadiness } from '@marsa/db';
import { db, storage } from '@/lib/server';

// Readiness probe (07 §6): database (1 s), migrations up to date, storage reachable, queue schema
// present. 200 when every check passes, otherwise 503; both list the checks. No secrets in the body.
export const dynamic = 'force-dynamic';

export async function GET() {
  const checks: Record<string, { ok: boolean; detail?: string }> = {
    ...(await databaseReadiness(asSystem(db()))),
  };
  try {
    await storage().get('health/sentinel');
    checks.storage = { ok: true };
  } catch {
    checks.storage = { ok: false, detail: 'storage unreachable' };
  }
  const ok = Object.values(checks).every((c) => c.ok);
  return Response.json(
    { status: ok ? 'ready' : 'not_ready', checks },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
