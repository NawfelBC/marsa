import { formatNumber } from '@marsa/core/format';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { canWorkTenders } from '@marsa/core/roles';
import { organizationsRepo, tenantsRepo, tendersRepo } from '@marsa/db';
import { DataTable, EmptyState, StatusDot } from '@marsa/ui';
import { Sheet } from 'lucide-react';
import type { Metadata } from 'next';
import { requireAppUser } from '@/lib/session';
import { AutoRefresh } from '../../_components/auto-refresh';
import { AppScreen } from '../_shell/screen';
import {
  STATUS,
  TENDER_VIEWS,
  inTenderView,
  isWorking,
  parseTenderView,
  pricedOf,
  tenderOutline,
  type TenderView,
} from './_lib/view';
import { TenderDrop, UploadTenderButton } from './forms';

export const metadata: Metadata = { title: 'Tenders' };

// Tenders (design/screens/Tenders; 02 §3.12 UI): the open tenders, those sent to the customer, or all,
// each with its customer, lanes, how many are priced, the gaps, the deadline and where it stands; a
// workbook dropped under the list starts the next one.

const href = (view: TenderView) => (view === 'open' ? '/app/tenders' : `/app/tenders?view=${view}`);

export default async function TendersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const view = parseTenderView((await searchParams).view);
  const { scope, user } = await requireAppUser('/app/tenders');
  const [tenant, tenders, customers] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tendersRepo.listTenders(scope),
    organizationsRepo.listOrganizations(scope, { kind: 'customer' }),
  ]);
  const outlines = await tendersRepo.laneOutlines(
    scope,
    tenders.map((t) => t.tender.id),
  );
  const tz = tenant.timezone;
  const all = tenders.map(({ tender, customerName }) => {
    const outline = tenderOutline(
      outlines.filter((o) => o.tenderId === tender.id),
      tender.currency,
    );
    // Before pricing there are no lanes to count as priced or gaps.
    const counted = tender.pricedCount + tender.gapCount > 0;
    return {
      id: tender.id,
      href: `/app/tenders/${tender.id}`,
      name: tender.name,
      status: tender.status,
      outline: [outline.modes, outline.into, tender.currency].filter(Boolean).join(' · '),
      customer: customerName ? displayOrganizationName(customerName) : 'No customer',
      lanes: tender.laneCount,
      priced: counted ? tender.pricedCount : null,
      gaps: counted ? tender.gapCount : null,
      deadline: tender.deadlineAt ? shortDate(tender.deadlineAt, tz) : '—',
    };
  });
  const rows = all.filter((r) => inTenderView(view, r.status));
  // No tender at all: the views describe nothing yet.
  const nothingYet = all.length === 0;
  const open = all.filter((r) => inTenderView('open', r.status)).length;
  const canWork = canWorkTenders(user);
  const actingAs = user.operator ? user.name : null;
  const options = customers.map((c) => ({ id: c.id, name: displayOrganizationName(c.name) }));
  const working = rows.some((r) => isWorking(r.status)) ? <AutoRefresh seconds={4} /> : null;
  const empty = (
    <EmptyState
      icon={<Sheet size={18} strokeWidth={1.8} aria-hidden />}
      title={all.length === 0 ? 'No tenders yet' : view === 'sent' ? 'Nothing sent yet' : 'No open tenders'}
    >
      {all.length === 0
        ? 'Upload a customer’s tender workbook: the Tender Analyst maps its columns, prices every lane from your rates and lists the gaps for your partners.'
        : view === 'sent'
          ? 'A tender is sent once a manager approves its cover email.'
          : 'Every tender went to its customer.'}
    </EmptyState>
  );
  const tabs = (phone: boolean) => (
    <nav className={phone ? 'seg full nowrap' : 'tabs list-tabs'} aria-label="Views">
      {TENDER_VIEWS.map((v) => {
        const on = v.key === view;
        return (
          <a
            key={v.key}
            href={href(v.key)}
            className={on ? 'on' : undefined}
            aria-current={on ? 'page' : undefined}
          >
            {phone && v.key === 'sent' ? 'Sent' : v.label}
            {v.key === 'open' ? (
              <>
                {' '}
                <span className="num">{formatNumber(open)}</span>
              </>
            ) : null}
          </a>
        );
      })}
    </nav>
  );
  const status = (r: (typeof rows)[number]) => (
    <StatusDot tone={STATUS[r.status].tone}>{STATUS[r.status].text}</StatusDot>
  );

  const desktop = (
    <>
      {working}
      <header className="list-head">
        <div className="list-title">
          <h1 className="h1 sm">Tenders</h1>
          <span className="meta">
            Big Excel tenders, priced from your rates by the Tender Analyst. Gaps go to your partners.
          </span>
        </div>
        {canWork ? <UploadTenderButton customers={options} actingAs={actingAs} /> : null}
      </header>
      {nothingYet ? null : tabs(false)}
      <section aria-label="Tender list" className="list-table two-line">
        <DataTable
          caption="Tenders"
          bare={nothingYet}
          rows={rows}
          rowKey={(r) => r.id}
          rowHref={(r) => r.href}
          empty={empty}
          columns={[
            {
              key: 'name',
              header: 'Tender',
              render: (r) => (
                <span className="stack" style={{ gap: 1 }}>
                  <span className="tnd-name">{r.name}</span>
                  {r.outline ? <span className="meta">{r.outline}</span> : null}
                </span>
              ),
            },
            { key: 'customer', header: 'Customer', render: (r) => r.customer },
            { key: 'lanes', header: 'Lanes', align: 'right', render: (r) => formatNumber(r.lanes) },
            {
              key: 'priced',
              header: 'Priced',
              render: (r) =>
                r.priced === null ? (
                  <span className="c-muted">—</span>
                ) : (
                  <span className="tnd-priced num">
                    <span className="tnd-bar" aria-hidden="true">
                      <b style={{ width: `${r.lanes ? Math.round((r.priced / r.lanes) * 100) : 0}%` }} />
                    </span>
                    {pricedOf(r.priced, r.lanes)}
                  </span>
                ),
            },
            {
              key: 'gaps',
              header: 'Gaps',
              align: 'right',
              render: (r) =>
                r.gaps === null ? (
                  <span className="c-muted">—</span>
                ) : (
                  <span className={r.gaps ? 'tnd-gaps' : undefined}>{formatNumber(r.gaps)}</span>
                ),
            },
            { key: 'deadline', header: 'Deadline', render: (r) => <span className="num">{r.deadline}</span> },
            { key: 'status', header: 'Status', render: status },
          ]}
        />
      </section>
      {canWork ? (
        <div className="tnd-drop-wrap">
          <TenderDrop customers={options} actingAs={actingAs} />
        </div>
      ) : null}
    </>
  );

  const phone = (
    <>
      {working}
      <h1 className="sr-only">Tenders</h1>
      {canWork ? <UploadTenderButton customers={options} actingAs={actingAs} block /> : null}
      {nothingYet ? null : tabs(true)}
      {rows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <section className="group" aria-label="Tender list">
          {rows.map((r) => (
            <a key={r.id} href={r.href} className="item item-col">
              <span className="item-top">
                <span className="item-title">{r.name}</span>
              </span>
              <span className="meta">
                {r.customer}
                {r.deadline === '—' ? null : <span className="nobreak"> · due {r.deadline}</span>}
              </span>
              {r.priced === null ? null : (
                <span className="meta num">
                  {pricedOf(r.priced, r.lanes)} priced
                  {r.gaps ? ` · ${formatNumber(r.gaps)} ${r.gaps === 1 ? 'gap' : 'gaps'}` : ''}
                </span>
              )}
              {status(r)}
            </a>
          ))}
        </section>
      )}
    </>
  );

  return (
    <AppScreen
      active="tenders"
      mainClassName="flush"
      desktop={desktop}
      mobile={{
        title: 'Tenders',
        subtitle: tenant.name,
        // Tenders opens from More on a phone: back to it, no tab bar (as Quotes and Customers).
        back: { href: '/app/more', label: 'More' },
        body: phone,
      }}
    />
  );
}
