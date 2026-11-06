import { isRoleInPackage } from '@marsa/core/crew';
import { FREIGHT_TERMS, SUPPLIER_TYPE_LABEL, supplierTypeOf } from '@marsa/core/freight';
import { formatDuration } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { rateRequestsRepo, tenantsRepo } from '@marsa/db';
import { DataTable, EmptyState, MobileList, MobileListItem, Term } from '@marsa/ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'Supplier scorecard' };

// Supplier scorecard (M15, B251): how each supplier answers the Procurement Officer's rate requests, from
// the company's own requests: how often they reply, how fast, how often their offer was the cheapest and
// how often it was the one quoted. The same figures rank them for the next request.

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—');

export default async function SuppliersPage() {
  const { scope } = await requireAppUser('/app/suppliers');
  const tenant = await tenantsRepo.getTenant(scope);
  if (!isRoleInPackage('procurement_officer', tenant.package)) notFound();
  const candidates = await rateRequestsRepo.supplierCandidates(scope);
  const rows = candidates
    .map((c) => ({
      id: c.id,
      name: displayOrganizationName(c.name),
      type: SUPPLIER_TYPE_LABEL[supplierTypeOf(c.tags, c.kind)],
      asked: c.asked,
      replyRate: pct(c.answered, c.asked),
      median: c.medianReplyHours === null ? '—' : formatDuration(c.medianReplyHours * 3600),
      cheapest: c.compared > 0 ? `${c.cheapest} of ${c.compared}` : '—',
      chosen: c.chosen > 0 ? String(c.chosen) : '—',
      lanes: c.lanes.reduce((s, l) => s + l.count, 0),
    }))
    .sort((a, b) => b.asked - a.asked || b.lanes - a.lanes || a.name.localeCompare(b.name));
  const askedRows = rows.filter((r) => r.asked > 0);
  const notAsked = rows.filter((r) => r.asked === 0);
  const intro = (
    <p className="meta" style={{ margin: 0 }}>
      How your suppliers answer rate requests. “Cheapest” counts requests where two or more offers were
      compared <Term tip={FREIGHT_TERMS.allIn}>all-in</Term>.
    </p>
  );
  const notAskedLine =
    notAsked.length > 0 ? (
      <p className="meta" style={{ margin: 0 }}>
        Not asked yet:{' '}
        {notAsked.map((r, i) => (
          <span key={r.id}>
            {i > 0 ? ', ' : ''}
            <a href={`/app/suppliers/${r.id}`} className="lnk">
              {r.name}
            </a>
          </span>
        ))}
        .{' '}
        <a href="/app/settings/partners" className="lnk">
          Manage suppliers
        </a>
      </p>
    ) : null;
  const empty = (
    <EmptyState title={rows.length ? 'No rate requests sent yet' : 'No suppliers yet'}>
      {rows.length
        ? 'Their replies fill this page once the Procurement Officer’s first requests go out.'
        : 'Add your shipping lines, NVOCCs, agents and truckers in Settings › Partners. Their replies fill this page.'}
    </EmptyState>
  );
  return (
    <AppScreen
      active="quotes"
      mobile={{
        title: 'Supplier scorecard',
        back: { href: '/app/quotes', label: 'Quotes' },
        body: (
          <div className="stack" style={{ gap: 12 }}>
            {intro}
            {askedRows.length === 0 ? (
              empty
            ) : (
              <MobileList>
                {askedRows.map((r) => (
                  <MobileListItem
                    key={r.id}
                    href={`/app/suppliers/${r.id}`}
                    title={r.name}
                    meta={[
                      r.type,
                      `asked ${r.asked}`,
                      `replied ${r.replyRate}`,
                      r.median !== '—' ? `median ${r.median}` : null,
                      r.cheapest !== '—' ? `cheapest ${r.cheapest}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                ))}
              </MobileList>
            )}
            {notAskedLine}
          </div>
        ),
      }}
      desktop={
        <div className="stack" style={{ gap: 16 }}>
          <header className="page-head">
            <div className="page-head-text">
              <h1 className="h1 sm">Supplier scorecard</h1>
            </div>
          </header>
          {intro}
          {askedRows.length === 0 ? (
            empty
          ) : (
            <div className="panel">
              <DataTable
                caption="Supplier scorecard"
                density="compact"
                rows={askedRows}
                rowKey={(r) => r.id}
                columns={[
                  {
                    key: 'name',
                    header: 'Supplier',
                    strong: true,
                    render: (r) => (
                      <a className="lnk" href={`/app/suppliers/${r.id}`}>
                        {r.name}
                      </a>
                    ),
                  },
                  { key: 'type', header: 'Type', muted: true, render: (r) => r.type },
                  { key: 'asked', header: 'Asked', align: 'right', render: (r) => String(r.asked) },
                  { key: 'reply', header: 'Reply rate', align: 'right', render: (r) => r.replyRate },
                  { key: 'median', header: 'Median reply', align: 'right', render: (r) => r.median },
                  { key: 'cheapest', header: 'Cheapest', align: 'right', render: (r) => r.cheapest },
                  { key: 'chosen', header: 'Chosen', align: 'right', render: (r) => r.chosen },
                ]}
              />
            </div>
          )}
          {notAskedLine}
        </div>
      }
    />
  );
}
