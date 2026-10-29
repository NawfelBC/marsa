import { CREW, CREW_ROLE_KEYS, type CrewRoleKey } from '@marsa/core/crew';
import { auditRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { Button, Input, Label, Select } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';
import { SettingsSection } from '../_components/rows';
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
      section="audit"
      actions={
        <form method="post" action="/app/settings/audit/export">
          {Object.entries(q).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <Button type="submit" size="sm">
            Export CSV
          </Button>
        </form>
      }
    >
      <SettingsSection
        title="Audit log"
        meta={`Everything that happened in Marsa, newest first. Entries cannot be changed. ${tenant.name} · times in ${tenant.timezone}.`}
      >
        <form
          method="get"
          action="/app/settings/audit"
          className="set-inset"
          aria-label="Filter the audit log"
        >
          <div className="set-inset-fields">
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
          <div className="set-row-actions">
            {filtered ? (
              <Button href="/app/settings/audit" variant="ghost">
                Clear
              </Button>
            ) : null}
            <Button type="submit" variant="secondary">
              Show
            </Button>
          </div>
        </form>
        {shown.length === 0 ? (
          <p className="meta set-after">
            {filtered ? 'Nothing matches these filters.' : 'Nothing logged yet.'}
          </p>
        ) : (
          <div
            className="panel tbl-wrap set-after"
            tabIndex={0}
            role="group"
            aria-label="Audit log entries list"
          >
            <table className="tbl">
              <caption className="sr-only">Audit log entries</caption>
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
                    <td className="num">{time.format(r.createdAt)}</td>
                    <td>{actor(r)}</td>
                    <td className="strong set-cell-wrap">{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {older ? (
          <a
            href={`/app/settings/audit${auditQueryString(q, { before: older.createdAt.toISOString(), beforeId: older.id })}`}
            className="lnk set-after"
          >
            Older entries
          </a>
        ) : null}
      </SettingsSection>
    </SettingsFrame>
  );
}
