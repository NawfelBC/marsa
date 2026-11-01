import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { auditRepo, tenantsRepo, usersRepo, writeAudit } from '@marsa/db';
import { NextResponse } from 'next/server';
import { requireAppUser } from '@/lib/session';
import { env } from '@/lib/server';
import { toCsv } from '../../data/_lib/csv';
import { auditFilter, readAuditQuery } from '../_lib/filter';

// The audit log's export (02 §2.13): the filtered entries as CSV, at most 10,000, logged itself.

const MAX_ROWS = 10_000;

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (
    origin &&
    origin !== new URL(env().APP_URL).origin &&
    new URL(origin).host !== request.headers.get('host')
  )
    return NextResponse.json({ error: 'Refused' }, { status: 403 });
  const { user, scope } = await requireAppUser('/app/settings/audit');
  // The viewed person's role decides, as on every page: an operator viewing as staff sees what staff see
  // (the operator's own export is on /ops).
  if (user.role !== 'owner' && user.role !== 'manager')
    return NextResponse.json(
      { error: 'Only owners and managers can export the audit log.' },
      { status: 403 },
    );
  const form = await request.formData().catch(() => null);
  const q = readAuditQuery((k) => {
    const v = form?.get(k);
    return typeof v === 'string' ? v : null;
  });
  const [tenant, team] = await Promise.all([tenantsRepo.getTenant(scope), usersRepo.listUsers(scope)]);
  const names = new Map(team.map((u) => [u.id, u.name]));
  const rows = await auditRepo.listAudit(scope, { ...auditFilter(q, tenant.timezone), limit: MAX_ROWS });
  await writeAudit(scope, {
    action: 'audit.exported',
    summary: `${user.name} exported ${rows.length} audit log entries`,
    subjectType: 'tenant',
    subjectId: scope.tenantId,
    details: { filter: q },
  });
  const csv = toCsv(
    rows.map((r) => ({
      when: r.createdAt,
      who:
        r.actorType === 'crew' && r.actorRoleKey
          ? CREW[r.actorRoleKey as CrewRoleKey].title
          : r.actorType === 'user'
            ? (names.get(r.actorUserId ?? '') ?? r.actorUserId)
            : r.actorType,
      action: r.action,
      summary: r.summary,
      subject_type: r.subjectType,
      subject_id: r.subjectId,
      trace_id: r.traceId,
    })),
  );
  return new NextResponse(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="marsa-audit-log.csv"',
      'cache-control': 'no-store',
    },
  });
}
