import { CREW } from '@marsa/core/crew';
import { percentOf } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { ACTIVE_STAGES, modeLabel, routeLabel, STAGE_LABELS } from '@marsa/core/shipments';
import { shipmentViewsRepo } from '@marsa/db';
import { Button, DataTable, EmptyState, FilterMenu, IconButton, StatusDot, TOP_ICON_PROPS } from '@marsa/ui';
import { Download, Map as MapIcon, Package, Plus, Search } from 'lucide-react';
import type { Metadata } from 'next';
import { hasFilters, listHref, parseListQuery } from '@/lib/shipment-filters';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';

export const metadata: Metadata = { title: 'Shipments' };

// Shipments (02 §2.6, design/screens/Shipments, PhoneShipments): view tabs with their counts, search and
// filters, and one row per shipment. Every filter is in the URL, so a view can be shared.

const SUBTITLE = 'Every email and document is linked automatically';

type Row = shipmentViewsRepo.ShipmentRow;

/** The documents column: a short bar (red while something required is missing) and "5 / 7". */
function Documents({ row }: { row: Row }) {
  const { received, required } = row.documents;
  const width = percentOf(received, required) ?? 0;
  return (
    <span className="num">
      <span className="docbar" aria-hidden="true">
        <b
          className={received < required && row.state.tone === 'crit' ? 'crit' : undefined}
          style={{ width: `${width}%` }}
        />
      </span>
      {received} / {required}
    </span>
  );
}

export default async function ShipmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { filter, page } = parseListQuery(await searchParams);
  const { scope, tenant, now } = await shellData();
  const tz = tenant.timezone;
  const [list, counts, k, customers] = await Promise.all([
    shipmentViewsRepo.listRows(scope, { filter, page, now, timeZone: tz }),
    shipmentViewsRepo.viewCounts(scope, { filter, now, timeZone: tz }),
    shipmentViewsRepo.kpis(scope, { now, timeZone: tz }),
    shipmentViewsRepo.customerOptions(scope),
  ]);
  const filtered = hasFilters(filter);
  // No shipment at all (not a filter that matched none): the views, filters and pager describe nothing.
  const nothingYet = !filtered && list.total === 0;
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  const showing =
    list.total === 0
      ? 'No shipments'
      : `${first.toLocaleString('en-US')}–${last.toLocaleString('en-US')} of ${list.total.toLocaleString('en-US')}`;

  // The views: each keeps the mode, customer and search, and replaces the others (Delivered is itself a
  // status). Their counts are the totals of the lists they open, under the same mode, customer and search.
  const viewBase = { attention: undefined, week: undefined, stage: undefined };
  const delivered = filter.stage === 'delivered';
  const views = [
    {
      key: 'active',
      label: 'Active',
      count: counts.active,
      href: listHref(filter, viewBase),
      active: !filter.attention && !filter.week && !delivered,
    },
    {
      key: 'attention',
      label: 'Needs attention',
      count: counts.attention,
      href: listHref(filter, { ...viewBase, attention: true }),
      active: Boolean(filter.attention),
    },
    {
      key: 'arriving',
      label: 'Arriving this week',
      short: 'Arriving',
      count: counts.arriving,
      href: listHref(filter, { ...viewBase, week: 'arriving' }),
      active: filter.week === 'arriving',
    },
    {
      key: 'departing',
      label: 'Departing this week',
      short: 'Departing',
      count: counts.departing,
      href: listHref(filter, { ...viewBase, week: 'departing' }),
      active: filter.week === 'departing',
    },
    {
      key: 'delivered',
      label: 'Delivered',
      href: listHref(filter, { ...viewBase, stage: 'delivered' }),
      active: delivered,
    },
  ];

  const empty = (
    <EmptyState
      icon={<Package size={18} strokeWidth={1.8} aria-hidden />}
      title={filtered ? 'No shipment matches these filters' : 'No shipments yet'}
      action={
        filtered ? (
          <Button size="sm" href="/app/shipments">
            Clear filters
          </Button>
        ) : (
          <Button size="sm" variant="primary" href="/app/settings/connections">
            Connect a mailbox
          </Button>
        )
      }
    >
      {filtered
        ? 'Search looks in shipment, B/L and container numbers and customer names.'
        : 'They appear here as soon as your mailbox is connected and the first booking email arrives.'}
    </EmptyState>
  );

  // Search keeps the other filters: they ride along as hidden fields of the GET form.
  const searchForm = (lg: boolean) => (
    <form action="/app/shipments" role="search" className={lg ? 'list-search lg' : 'list-search'}>
      <label className={lg ? 'field lg' : 'field'}>
        <Search size={lg ? 17 : 14} strokeWidth={1.8} aria-hidden="true" />
        <span className="sr-only">Search shipments</span>
        <input
          type="search"
          name="q"
          defaultValue={filter.q ?? ''}
          placeholder="Shipment, B/L, container, customer"
        />
      </label>
      {filter.mode ? <input type="hidden" name="mode" value={filter.mode} /> : null}
      {filter.stage ? <input type="hidden" name="stage" value={filter.stage} /> : null}
      {filter.customerId ? <input type="hidden" name="customer" value={filter.customerId} /> : null}
      {filter.attention ? <input type="hidden" name="attention" value="1" /> : null}
      {filter.week ? <input type="hidden" name="week" value={filter.week} /> : null}
      {filter.freeTime ? <input type="hidden" name="freetime" value="1" /> : null}
    </form>
  );

  const filterMenus = (
    <>
      <FilterMenu
        label="Mode"
        options={[
          { label: 'Any mode', href: listHref(filter, { mode: undefined }), active: false },
          { label: 'Sea', href: listHref(filter, { mode: 'sea' }), active: filter.mode === 'sea' },
          { label: 'Air', href: listHref(filter, { mode: 'air' }), active: filter.mode === 'air' },
          { label: 'Road', href: listHref(filter, { mode: 'road' }), active: filter.mode === 'road' },
        ]}
      />
      <FilterMenu
        label="Status"
        options={[
          { label: 'Any status', href: listHref(filter, { stage: undefined }), active: false },
          ...ACTIVE_STAGES.map((s) => ({
            label: STAGE_LABELS[s],
            href: listHref(filter, { stage: s }),
            active: filter.stage === s,
          })),
        ]}
      />
      <FilterMenu
        label="Free time"
        options={[
          { label: 'Any free time', href: listHref(filter, { freeTime: undefined }), active: false },
          {
            label: 'Free time ending',
            href: listHref(filter, { freeTime: true }),
            active: Boolean(filter.freeTime),
          },
        ]}
      />
      <FilterMenu
        label="Customer"
        options={[
          { label: 'Any customer', href: listHref(filter, { customerId: undefined }), active: false },
          ...customers.map((c) => ({
            label: displayOrganizationName(c.name),
            href: listHref(filter, { customerId: c.id }),
            active: filter.customerId === c.id,
          })),
        ]}
      />
    </>
  );

  const pager = (
    <footer className="list-foot">
      <span className="meta num">{showing}</span>
      <div className="cluster" style={{ gap: 6 }}>
        <Button
          size="sm"
          href={list.page > 1 ? listHref(filter, { page: list.page - 1 }) : undefined}
          disabled={list.page <= 1}
          disabledReason="This is the first page"
        >
          Previous
        </Button>
        <Button
          size="sm"
          href={list.page < list.pageCount ? listHref(filter, { page: list.page + 1 }) : undefined}
          disabled={list.page >= list.pageCount}
          disabledReason="This is the last page"
        >
          Next
        </Button>
      </div>
    </footer>
  );

  const desktop = (
    <>
      <header className="list-head">
        <div className="list-title">
          <h1 className="h1 sm">Shipments</h1>
          <span className="meta">{SUBTITLE}</span>
        </div>
        <div className="cluster" style={{ gap: 8 }}>
          <Button href="/app/advisories" variant="ghost">
            Carrier advisories
          </Button>
          <Button href="/app/map" variant="ghost">
            <MapIcon size={14} strokeWidth={1.8} aria-hidden />
            Map view
          </Button>
          <Button href={listHref(filter, {}, '/app/shipments/export')} download>
            <Download size={15} strokeWidth={1.8} aria-hidden />
            Export
          </Button>
          <Button href="/app/shipments/new" variant="primary">
            <Plus size={15} strokeWidth={1.8} aria-hidden />
            New shipment
          </Button>
        </div>
      </header>
      {nothingYet ? null : (
        <>
          <nav className="tabs list-tabs" aria-label="Views">
            {views.map((v) => (
              <a
                key={v.key}
                href={v.href}
                className={v.active ? 'on' : undefined}
                aria-current={v.active ? 'page' : undefined}
              >
                {v.label}
                {v.count !== undefined ? (
                  <>
                    {' '}
                    <span>{v.count.toLocaleString('en-US')}</span>
                  </>
                ) : null}
              </a>
            ))}
          </nav>
          <div className="list-bar">
            {searchForm(false)}
            {filterMenus}
            {k.documentsCompletePercent !== null ? (
              <span className="meta list-meta">
                Documents complete <strong className="num">{k.documentsCompletePercent}%</strong>
              </span>
            ) : null}
          </div>
        </>
      )}
      <section aria-label="Shipment list" className="list-table">
        <DataTable
          caption={views.find((v) => v.active)?.label ?? 'Shipments'}
          density="roomy"
          rows={list.rows}
          rowKey={(r) => r.id}
          rowHref={(r) => `/app/shipments/${r.ref}`}
          empty={empty}
          bare={nothingYet}
          columns={[
            {
              key: 'ref',
              header: 'Shipment',
              strong: true,
              render: (r) => <span className="num">{r.ref}</span>,
            },
            { key: 'customer', header: 'Customer', render: (r) => r.customerName ?? '—' },
            {
              key: 'mode',
              header: 'Mode',
              hideBelow: 1200,
              render: (r) => modeLabel(r.mode, r.containers, r.packageType, 'short'),
            },
            { key: 'route', header: 'Route', render: (r) => routeLabel(r.originName, r.destinationName) },
            {
              key: 'date',
              header: 'Key date',
              render: (r) => (
                <span className={r.keyDate.kind === 'location' ? undefined : 'num'}>{r.keyDate.label}</span>
              ),
            },
            { key: 'docs', header: 'Documents', hideBelow: 1200, render: (r) => <Documents row={r} /> },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <span className="cluster" style={{ gap: 8 }}>
                  <StatusDot tone={r.state.tone}>{r.state.label}</StatusDot>
                  {r.freeTime && r.state.short !== 'Free time' ? (
                    <StatusDot
                      tone={
                        r.freeTime.tone === 'crit' ? 'crit' : r.freeTime.tone === 'warn' ? 'warn' : 'muted'
                      }
                    >
                      {r.freeTime.label}
                    </StatusDot>
                  ) : null}
                </span>
              ),
            },
            {
              key: 'who',
              header: 'Handled by',
              hideBelow: 1200,
              render: (r) => CREW[r.state.handledBy].title,
            },
          ]}
        />
      </section>
      {nothingYet ? null : pager}
    </>
  );

  const mobileBody = (
    <>
      <h1 className="sr-only">Shipments</h1>
      {nothingYet ? null : (
        <>
          {searchForm(true)}
          <nav className="tabs scroll" aria-label="Views">
            {views.map((v) => (
              <a
                key={v.key}
                href={v.href}
                className={v.active ? 'on' : undefined}
                aria-current={v.active ? 'page' : undefined}
              >
                {v.short ?? v.label}
                {v.count !== undefined ? (
                  <>
                    {' '}
                    <span>{v.count.toLocaleString('en-US')}</span>
                  </>
                ) : null}
              </a>
            ))}
          </nav>
          <div className="cluster" style={{ gap: 8 }}>
            {filterMenus}
          </div>
        </>
      )}
      {list.rows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <section className="group" aria-label="Shipment list">
          {list.rows.map((r) => (
            <a key={r.id} href={`/app/shipments/${r.ref}`} className="item item-col">
              <span className="item-top">
                <span className="num">{r.ref}</span>
                <StatusDot tone={r.state.tone}>{r.state.label}</StatusDot>
              </span>
              <span className="item-line">
                {routeLabel(r.originName, r.destinationName)} ·{' '}
                {modeLabel(r.mode, r.containers, r.packageType, 'short')}
              </span>
              <span className="meta">
                {r.customerName ?? '—'} · {r.keyDate.label}
              </span>
            </a>
          ))}
        </section>
      )}
      {list.page < list.pageCount ? (
        <Button href={listHref(filter, { page: list.page + 1 })} block>
          Show more
        </Button>
      ) : null}
      <a href="/app/advisories" className="lnk" style={{ alignSelf: 'center' }}>
        Carrier advisories
      </a>
    </>
  );

  return (
    <AppScreen
      active="shipments"
      mainClassName="flush"
      desktop={desktop}
      mobile={{
        title: 'Shipments',
        subtitle: `${k.active.toLocaleString('en-US')} active`,
        dense: true,
        actions: (
          <>
            <IconButton touch href="/app/map" label="Map view" icon={<MapIcon {...TOP_ICON_PROPS} />} />
            <IconButton
              touch
              href="/app/shipments/new"
              label="New shipment"
              icon={<Plus {...TOP_ICON_PROPS} />}
            />
          </>
        ),
        body: mobileBody,
      }}
    />
  );
}
