import { isoWeek } from '@marsa/core/time';
import { reportsRepo, tenantsRepo } from '@marsa/db';
import { reportPdf } from '@/lib/report-pdf';
import { requireAppUser } from '@/lib/session';
import { parsePeriod, periodSlug, reportView } from '../../_lib/view';

// GET /app/reports/{2026-W43|2026-10}/pdf: the report as a PDF download.

export async function GET(_req: Request, { params }: { params: Promise<{ period: string }> }) {
  const period = parsePeriod((await params).period);
  if (!period) return new Response('Not found', { status: 404 });
  const { scope } = await requireAppUser('/app/reports');
  const [report, tenant] = await Promise.all([
    reportsRepo.getReport(scope, { periodKind: period.kind, periodStart: period.start }),
    tenantsRepo.getTenant(scope),
  ]);
  if (!report) return new Response('Not found', { status: 404 });
  const bytes = await reportPdf(reportView(report, tenant.currency), {
    company: tenant.name,
    kind: period.kind,
  });
  const slug = periodSlug(period.kind, period.start, isoWeek(period.start).week);
  return new Response(new Uint8Array(bytes).buffer as ArrayBuffer, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="marsa-results-${slug}.pdf"`,
      'cache-control': 'private, no-store',
    },
  });
}
