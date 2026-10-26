import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { AUDIT_ACTOR_TYPES, type AuditActorType } from '@marsa/core/enums';
import { auditRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { Card, CardHeader, EmptyState } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { SettingsFrame } from '../_components/frame';

export const metadata: Metadata = { title: 'Audit log' };

const PAGE = 100;
const WHO: Record<string, string> = {
  all: 'Everyone',
  user: 'People',
  crew: 'Crew',
  operator: 'Operator',
  system: 'System',
};

/** The company's audit log (Settings › Data and security › View audit log): owners and managers. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { user, scope } = await requireAppUser('/app/settings/audit');
  if (user.role !== 'owner' && user.role !== 'manager' && !user.operator) notFound();
  const who = AUDIT_ACTOR_TYPES.includes(query.who as AuditActorType)
    ? (query.who as AuditActorType)
    : undefined;
  const before =
    query.before && !Number.isNaN(Date.parse(query.before))
      ? new Date(Date.parse(query.before) - 1)
      : undefined;
  const [rows, team, tenant] = await Promise.all([
    auditRepo.listAudit(scope, {
      ...(who ? { actorType: who } : {}),
      ...(before ? { to: before } : {}),
      limit: PAGE + 1,
    }),
    usersRepo.listUsers(scope),
    tenantsRepo.getTenant(scope),
  ]);
  const names = new Map(team.map((u) => [u.id, u.name]));
  const shown = rows.slice(0, PAGE);
  const older = rows.length > PAGE ? shown[shown.length - 1]!.createdAt : null;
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
  const href = (w: string, extra = '') =>
    `/app/settings/audit${w === 'all' ? (extra ? `?${extra}` : '') : `?who=${w}${extra ? `&${extra}` : ''}`}`;
  return (
    <SettingsFrame
      section="data"
      title="Audit log"
      sub="Everything that happened in Marsa, newest first. Entries cannot be changed."
    >
      <Card as="section" aria-label="Audit log" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <CardHeader title="Audit log" subtitle={`${tenant.name} · times in ${tenant.timezone}`} />
        <nav className="m-cluster" aria-label="Filter by who" style={{ gap: 6 }}>
          {['all', 'user', 'crew', 'operator', 'system'].map((w) => {
            const on = (who ?? 'all') === w;
            return (
              <a
                key={w}
                href={href(w)}
                className={on ? 'm-chip m-chip--accent' : 'm-chip m-chip--muted'}
                aria-current={on ? 'true' : undefined}
              >
                {WHO[w]}
              </a>
            );
          })}
        </nav>
        {shown.length === 0 ? (
          <EmptyState>Nothing logged yet.</EmptyState>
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
                    <td data-label="What">{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {older ? (
          <a
            href={href(who ?? 'all', `before=${encodeURIComponent(older.toISOString())}`)}
            style={{ fontSize: 13, fontWeight: 700 }}
          >
            Older entries
          </a>
        ) : null}
      </Card>
    </SettingsFrame>
  );
}
