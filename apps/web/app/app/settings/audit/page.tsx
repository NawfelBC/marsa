import { CREW, CREW_ROLE_KEYS, type CrewRoleKey } from '@marsa/core/crew';
import { auditRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { Button, Card, CardHeader, EmptyState, Input, Label, Select } from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { auditFilter, auditQueryString, readAuditQuery } from './_lib/filter';

export const metadata: Metadata = { title: 'Audit log' };

const PAGE = 100;
const WHO: Record<string, string> = { user: 'People', crew: 'Crew', operator: 'Operator', system: 'System' };
const SUBJECTS = [
  'shipment',
  'quote',
  'approval',
  'supplier_invoice',
  'message',
  'organization',
  'tender',
  'tenant',
  'user',
];
const words = (s: string) => s.replace(/[._]/g, ' ');

/** The company's audit log (02 §2.13): filterable, paged, exportable; owners, managers and the operator. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const { user, scope } = await requireAppUser('/app/settings/audit');
  if (user.role !== 'owner' && user.role !== 'manager' && !user.operator) notFound();
  const [tenant, team, actions] = await Promise.all([
    tenantsRepo.getTenant(scope),
    usersRepo.listUsers(scope),
    auditRepo.auditActions(scope),
  ]);
  const q = readAuditQuery((k) => params[k]);
  const before =
    params.before &&
    !Number.isNaN(Date.parse(params.before)) &&
    params.beforeId &&
    /^[0-9a-f-]{36}$/i.test(params.beforeId)
      ? { createdAt: new Date(params.before), id: params.beforeId }
      : undefined;
  const rows = await auditRepo.listAudit(scope, {
    ...auditFilter(q, tenant.timezone),
    ...(before ? { before } : {}),
    limit: PAGE + 1,
  });
  const names = new Map(team.map((u) => [u.id, u.name]));
  const shown = rows.slice(0, PAGE);
  const older = rows.length > PAGE ? shown[shown.length - 1]! : null;
  const time = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tenant.timezone,
  });
  const actor = (r: (typeof rows)[number]) =>
    r.actorType === 'crew' && r.actorRoleKey
      ? CREW[r.actorRoleKey as CrewRoleKey].title
      : r.actorType === 'operator'
        ? 'Marsa operator'
        : r.actorType === 'system'
          ? 'Marsa'
          : (names.get(r.actorUserId ?? '') ?? 'Someone');
  const filtered = Object.values(q).some(Boolean);
  return (
    <SettingsFrame
      section="data"
      title="Audit log"
      sub="Everything that happened in Marsa, newest first. Entries cannot be changed."
    >
      <Card as="section" aria-label="Filter the audit log">
        <form method="get" action="/app/settings/audit" className="m-stack" style={{ gap: 12 }}>
          <div className="st-fields">
            <Label label="From">
              <Input type="date" name="from" defaultValue={q.from} />
            </Label>
            <Label label="To">
              <Input type="date" name="to" defaultValue={q.to} />
            </Label>
            <Label label="Who">
              <Select
                name="who"
                defaultValue={q.who}
                placeholder="Everyone"
                options={Object.entries(WHO).map(([value, label]) => ({ value, label }))}
              />
            </Label>
            <Label label="Crew member">
              <Select
                name="role"
                defaultValue={q.role}
                placeholder="Any"
                options={CREW_ROLE_KEYS.map((k) => ({ value: k, label: CREW[k].title }))}
              />
            </Label>
            <Label label="Person">
              <Select
                name="user"
                defaultValue={q.user}
                placeholder="Anyone"
                options={team.map((u) => ({ value: u.id, label: u.name }))}
              />
            </Label>
            <Label label="Action">
              <Select
                name="action"
                defaultValue={q.action}
                placeholder="Any"
                options={actions.map((a) => ({ value: a, label: words(a) }))}
              />
            </Label>
            <Label label="About">
              <Select
                name="subject"
                defaultValue={q.subject}
                placeholder="Anything"
                options={SUBJECTS.map((s) => ({ value: s, label: words(s) }))}
              />
            </Label>
          </div>
          <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
            {filtered ? (
              <a className="m-btn m-btn--ghost" href="/app/settings/audit">
                Clear
              </a>
            ) : null}
            <Button type="submit" variant="secondary">
              Show
            </Button>
          </div>
        </form>
      </Card>
      <Card as="section" aria-label="Audit log" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <CardHeader
          title="Audit log"
          subtitle={`${tenant.name} · times in ${tenant.timezone}`}
          action={
            <form method="post" action="/app/settings/audit/export">
              {Object.entries(q).map(([k, v]) =>
                v ? <input key={k} type="hidden" name={k} value={v} /> : null,
              )}
              <Button type="submit" variant="secondary" size="sm">
                Export CSV
              </Button>
            </form>
          }
        />
        {shown.length === 0 ? (
          <EmptyState>{filtered ? 'Nothing matches these filters.' : 'Nothing logged yet.'}</EmptyState>
        ) : (
          <div className="m-tablewrap" tabIndex={0}>
            <table className="m-table st-rows">
              <caption className="m-sr">Audit log entries</caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Who</th>
                  <th scope="col">What</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td className="m-num" style={{ whiteSpace: 'nowrap' }}>
                      {time.format(r.createdAt)}
                    </td>
                    <td data-label="Who">{actor(r)}</td>
                    <td data-label="What" className="st-wide">
                      {r.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {older ? (
          <a
            href={`/app/settings/audit${auditQueryString(q, { before: older.createdAt.toISOString(), beforeId: older.id })}`}
            style={{ fontSize: 13, fontWeight: 700 }}
          >
            Older entries
          </a>
        ) : null}
      </Card>
    </SettingsFrame>
  );
}
