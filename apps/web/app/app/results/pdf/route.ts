import { tenantsRepo } from '@marsa/db';
import { resultsPdf } from '@/lib/results-pdf';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { loadResults } from '../load';

// GET /app/results/pdf?period=week|month|all: the Results page as a PDF download.

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('period');
  const kind = raw === 'month' || raw === 'all' ? raw : 'week';
  const { scope } = await requireAppUser('/app/results');
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  const r = await loadResults(scope, {
    kind,
    now,
    timeZone: tenant.timezone,
    rules,
    tenantCreatedAt: tenant.createdAt,
  });
  const bytes = await resultsPdf(r, tenant.name);
  return new Response(new Uint8Array(bytes).buffer as ArrayBuffer, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="marsa-results-${kind}.pdf"`,
      'cache-control': 'private, no-store',
    },
  });
}
