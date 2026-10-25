import { asOperator, opsConsoleRepo } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { tracedRoute } from '@/lib/request-context';
import { db } from '@/lib/server';
import { getSignedInUser } from '@/lib/session';
import { auditFilter, csvCell } from '../../_lib/audit-filter';

// Audit CSV export (07 §4.7): the current filter, newest first, at most 10,000 rows. Operators only.
const MAX_ROWS = 10_000;

export const GET = tracedRoute(async (request: NextRequest) => {
  const user = await getSignedInUser();
  if (!user || user.role !== 'operator') return new Response('Not found', { status: 404 });
  const sp = Object.fromEntries(request.nextUrl.searchParams);
  const tenant = z.uuid().safeParse(sp.tenant);
  const op = asOperator(db(), { userId: user.id, role: user.role }, currentTraceId());
  const { rows } = await opsConsoleRepo.searchAuditForOps(
    op,
    auditFilter(sp, tenant.success ? tenant.data : null),
    {
      limit: MAX_ROWS,
    },
  );
  const header = [
    'time',
    'tenant',
    'actor_type',
    'actor',
    'crew_role',
    'action',
    'subject_type',
    'subject_id',
    'summary',
    'trace_id',
    'ip',
  ];
  const lines = rows.map((r) =>
    [
      r.createdAt,
      r.tenantName,
      r.actorType,
      r.actorName,
      r.actorRoleKey,
      r.action,
      r.subjectType,
      r.subjectId,
      r.summary,
      r.traceId,
      r.ip,
    ]
      .map(csvCell)
      .join(','),
  );
  // A cut-off export says so on its last line instead of looking complete.
  if (rows.length === MAX_ROWS) lines.push(csvCell(`Truncated at ${MAX_ROWS} rows: narrow the filter`));
  return new Response(`${header.join(',')}\n${lines.join('\n')}\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="marsa-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    },
  });
});
