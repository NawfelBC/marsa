import { advisoryImpact } from '@marsa/crew';
import { longDate } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { advisoriesRepo, tenantsRepo } from '@marsa/db';
import { DataTable, EmptyState, MobileList, MobileListItem, StatusDot, type Tone } from '@marsa/ui';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { businessNow } from '@/lib/server';
import { AppScreen } from '../_shell/screen';
import { AddAdvisoryForm } from './forms';

export const metadata: Metadata = { title: 'Carrier advisories' };

// Disruption Watch (M16, B264): every carrier advisory the crew read, newest first, with what it touches
// today in the company's quotes, shipments and supplier offers. An advisory can be added by PDF or text.

const STATUS: Record<string, { tone: Tone; word: string }> = {
  reading: { tone: 'info', word: 'Reading' },
  read: { tone: 'ok', word: 'Read' },
  failed: { tone: 'warn', word: 'Could not read' },
};

const isoDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));

export default async function AdvisoriesPage() {
  const { scope, user } = await requireAppUser('/app/advisories');
  const tenant = await tenantsRepo.getTenant(scope);
  const now = await businessNow(scope);
  const rules = await tenantsRepo.getRules(scope);
  const actingAs = user.operator ? user.name : null;
  const list = await advisoriesRepo.listAdvisories(scope);
  // The quotes, shipments and offers loaded once for every row.
  const subjects = list.some((a) => a.status === 'read')
    ? await advisoriesRepo.matchSubjects(scope, {
        today: localDateString(now, tenant.timezone),
        timeZone: tenant.timezone,
      })
    : undefined;
  const rows = await Promise.all(
    list.map(async (a) => {
      const impact =
        a.status === 'read'
          ? await advisoryImpact({ scope, rules, now, timeZone: tenant.timezone }, a.id, subjects)
          : null;
      return {
        id: a.id,
        carrier: a.carrierName ?? '—',
        title: a.title ?? (a.status === 'reading' ? 'Being read' : 'Advisory'),
        date: a.advisoryDate ? isoDay(a.advisoryDate) : longDate(a.createdAt, tenant.timezone),
        status: STATUS[a.status] ?? STATUS.read!,
        affects: impact
          ? impact.impacts.length
            ? impact.headline.replace(/^.* update: /, '')
            : 'Nothing of yours affected'
          : '—',
      };
    }),
  );
  const intro = (
    <p className="meta" style={{ margin: 0, maxWidth: '70ch' }}>
      Carriers’ advisories about surcharges, port changes, suspended bookings and free time. Emails are read
      when they arrive; add a PDF or pasted text below. What they touch is worked out from your open quotes,
      shipments and supplier offers.
    </p>
  );
  const empty = (
    <EmptyState title="No advisories yet">
      A carrier’s advisory email is read as soon as it arrives. You can also add one below.
    </EmptyState>
  );
  const href = (id: string) => `/app/advisories/${id}`;
  return (
    <AppScreen
      active="shipments"
      mobile={{
        title: 'Carrier advisories',
        back: { href: '/app/shipments', label: 'Shipments' },
        body: (
          <div className="stack" style={{ gap: 12 }}>
            {intro}
            {rows.length === 0 ? (
              empty
            ) : (
              <MobileList>
                {rows.map((r) => (
                  <MobileListItem
                    key={r.id}
                    href={href(r.id)}
                    title={`${r.carrier}: ${r.title}`}
                    meta={`${r.date} · ${r.status.word} · ${r.affects}`}
                  />
                ))}
              </MobileList>
            )}
            <AddAdvisoryForm actingAs={actingAs} />
          </div>
        ),
      }}
      desktop={
        <div className="stack" style={{ gap: 16 }}>
          <header className="page-head">
            <div className="page-head-text">
              <h1 className="h1 sm">Carrier advisories</h1>
            </div>
          </header>
          {intro}
          {rows.length === 0 ? (
            empty
          ) : (
            <div className="panel">
              <DataTable
                caption="Carrier advisories"
                density="compact"
                rows={rows}
                rowKey={(r) => r.id}
                rowHref={(r) => href(r.id)}
                columns={[
                  { key: 'date', header: 'Date', muted: true, render: (r) => r.date },
                  { key: 'carrier', header: 'Carrier', strong: true, render: (r) => r.carrier },
                  { key: 'title', header: 'Advisory', render: (r) => r.title },
                  { key: 'affects', header: 'Affects', render: (r) => r.affects },
                  {
                    key: 'status',
                    header: 'Status',
                    render: (r) => <StatusDot tone={r.status.tone}>{r.status.word}</StatusDot>,
                  },
                ]}
              />
            </div>
          )}
          <AddAdvisoryForm actingAs={actingAs} open={rows.length === 0} />
        </div>
      }
    />
  );
}
