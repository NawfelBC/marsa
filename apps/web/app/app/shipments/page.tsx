import { CREW } from '@marsa/core/crew';
import { modeLabel, needsAttention, routeLabel, STAGE_LABELS, ACTIVE_STAGES } from '@marsa/core/shipments';
import { displayOrganizationName } from '@marsa/core/names';
import { shipmentViewsRepo } from '@marsa/db';
import {
  Button,
  Card,
  Cell,
  Chip,
  DataTable,
  EmptyState,
  FilterChips,
  GroupedList,
  MobileCard,
  MobileIconButton,
  MobileList,
  MobileListItem,
  MobileSection,
  MobileStat,
  PageHead,
  Progress,
  SearchInput,
  StatGrid,
} from '@marsa/ui/legacy';
import { Bell, Plus } from 'lucide-react';
import type { Metadata } from 'next';
import { hasFilters, listHref, parseListQuery, phoneDate } from '@/lib/shipment-filters';
import { shellData } from '../_shell/data';
import { AppScreen } from '../_shell/screen';
import { ShipmentFilters } from './filters';

export const metadata: Metadata = { title: 'Shipments' };

const SUBTITLE = 'Every email and document is already linked to its shipment by your Operations Coordinator.';

export default async function ShipmentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { filter, page, all } = parseListQuery(await searchParams);
  const { scope, tenant, now, unread } = await shellData();
  const tz = tenant.timezone;
  const [list, k, customers, urgent, everything] = await Promise.all([
    shipmentViewsRepo.listRows(scope, { filter, page, now, timeZone: tz }),
    shipmentViewsRepo.kpis(scope, { now, timeZone: tz }),
    shipmentViewsRepo.customerOptions(scope),
    shipmentViewsRepo.listRows(scope, { filter: { attention: true }, now, timeZone: tz, pageSize: 200 }),
    shipmentViewsRepo.listRows(scope, { now, timeZone: tz, pageSize: 200 }),
  ]);
  const filtered = hasFilters(filter);
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  const showing =
    list.total === 0
      ? 'No shipments'
      : list.page === 1
        ? `Showing ${list.rows.length} of ${list.total.toLocaleString('en-US')}`
        : `Showing ${first.toLocaleString('en-US')}–${last.toLocaleString('en-US')} of ${list.total.toLocaleString('en-US')}`;
  const exportHref = listHref(filter, {}, '/app/shipments/export');

  const stats = (
    <section aria-label="Summary" className="m-kpis">
      <Card className="m-stat">
        <span className="m-stat-label">Arriving this week</span>
        <span className="m-stat-value">{k.arriving.total}</span>
        <span style={{ fontSize: 13, color: 'var(--muted)' }}>
          {k.arriving.sea} sea · {k.arriving.air} air · {k.arriving.road} road
        </span>
      </Card>
      <Card className="m-stat">
        <span className="m-stat-label">Departing this week</span>
        <span className="m-stat-value">{k.departing}</span>
        <span style={{ fontSize: 13, color: 'var(--muted)' }}>cut-offs tracked for all</span>
      </Card>
      <Card className="m-stat">
        <span className="m-stat-label">Documents complete</span>
        <span className="m-stat-value">
          {k.documentsCompletePercent === null ? '—' : `${k.documentsCompletePercent}%`}
        </span>
        <Progress thin value={k.documentsCompletePercent ?? 0} label="Documents complete" />
      </Card>
      <Card className="m-stat" glow={k.needAttention.total > 0}>
        <span className="m-stat-label" style={{ color: 'var(--text-2)' }}>
          Need attention
        </span>
        <span
          className="m-stat-value"
          style={k.needAttention.total > 0 ? { color: 'var(--accent-text)' } : undefined}
        >
          {k.needAttention.total}
        </span>
        <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
          {k.needAttention.missingDocuments} missing documents · {k.needAttention.mismatches} mismatches
        </span>
      </Card>
    </section>
  );

  const desktop = (
    <>
      <PageHead
        eyebrow="Shipments"
        title={`${k.active.toLocaleString('en-US')} active shipments`}
        sub={SUBTITLE}
        actions={
          <>
            <Button href={exportHref} size="lg" download>
              Export to Excel
            </Button>
            <Button href="/app/shipments/new" variant="primary" size="lg">
              New shipment
            </Button>
          </>
        }
      />
      {stats}
      <Card
        as="section"
        aria-label="Shipment list"
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <ShipmentFilters
          mode={filter.mode ?? 'all'}
          modeLinks={[
            { value: 'all', label: 'All', href: listHref(filter, { mode: undefined }) },
            { value: 'sea', label: 'Sea', href: listHref(filter, { mode: 'sea' }) },
            { value: 'air', label: 'Air', href: listHref(filter, { mode: 'air' }) },
            { value: 'road', label: 'Road', href: listHref(filter, { mode: 'road' }) },
          ]}
          stage={filter.stage ?? ''}
          stageOptions={ACTIVE_STAGES.map((s) => ({ value: s, label: `Status: ${STAGE_LABELS[s]}` }))}
          customer={filter.customerId ?? ''}
          customerOptions={customers.map((c) => ({ value: c.id, label: displayOrganizationName(c.name) }))}
          attention={{
            on: Boolean(filter.attention),
            href: listHref(filter, { attention: !filter.attention || undefined }),
          }}
          q={filter.q ?? ''}
          hrefFor={{
            stage: listHref(filter, { stage: undefined }),
            customer: listHref(filter, { customerId: undefined }),
            q: listHref(filter, { q: undefined }),
          }}
        />
        <DataTable
          caption="Active shipments"
          rows={list.rows}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              title={filtered ? 'No shipment matches these filters' : 'No active shipments yet'}
              action={filtered ? <Button href="/app/shipments">Clear filters</Button> : undefined}
            >
              {filtered
                ? 'Try another mode, status or customer, or search by B/L or container number.'
                : 'Shipments appear as soon as your crew links bookings from your mailbox, or when you add one.'}
            </EmptyState>
          }
          columns={[
            {
              key: 'ref',
              header: 'Shipment',
              render: (r) => (
                <a href={`/app/shipments/${r.ref}`} style={{ color: 'var(--text)' }}>
                  {r.ref}
                </a>
              ),
            },
            { key: 'customer', header: 'Customer', wrap: true, render: (r) => r.customerName ?? '—' },
            {
              key: 'mode',
              header: 'Mode',
              hideBelow: 1200,
              render: (r) => modeLabel(r.mode, r.containers, r.packageType),
            },
            {
              key: 'route',
              header: 'Route',
              wrap: true,
              render: (r) => routeLabel(r.originName, r.destinationName),
            },
            {
              key: 'date',
              header: 'Key date',
              render: (r) => (
                <span className={r.keyDate.kind === 'location' ? undefined : 'm-num'}>{r.keyDate.label}</span>
              ),
            },
            {
              key: 'docs',
              header: 'Documents',
              hideBelow: 1200,
              render: (r) => (
                <span className="m-num">{`${r.documents.received} / ${r.documents.required}`}</span>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => (
                <Chip tone={r.state.tone} dot>
                  {r.state.label}
                </Chip>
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
        <div className="m-head" style={{ fontSize: 13, color: 'var(--faint)' }}>
          <span>{showing}</span>
          <div style={{ display: 'flex', gap: 6 }}>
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
        </div>
      </Card>
    </>
  );

  // Phone: needs attention first, then the rest (or a flat filtered list).
  const urgentRows = urgent.rows;
  // Phone "On track": the most recently active shipments that do not need attention.
  const restRows = everything.rows.filter((r) => !needsAttention(r.state)).slice(0, 6);
  const mobileItem = (r: (typeof list.rows)[number]) => (
    <MobileListItem
      key={r.id}
      href={`/app/shipments/${r.ref}`}
      title={r.ref}
      badge={
        <Chip tone={r.state.tone} dot>
          {r.state.label}
        </Chip>
      }
      desc={
        <>
          <span style={{ display: 'block' }}>
            {r.customerName ?? '—'} · {modeLabel(r.mode, r.containers, r.packageType, 'compact')}
          </span>
          <span style={{ display: 'block', color: 'var(--text-2)' }}>
            {routeLabel(r.originName, r.destinationName)} · {phoneDate(r.keyDate)} · docs{' '}
            {r.documents.received}/{r.documents.required}
          </span>
        </>
      }
    />
  );
  const chips = [
    {
      label: 'Needs attention',
      count: urgent.total,
      href: listHref({}, { attention: true }),
      // The phone opens on what needs attention (mockup), so the chip is on by default.
      active: Boolean(filter.attention) || (!filtered && !all),
    },
    { label: 'All', href: listHref({}, { all: true }), active: !filtered && all },
    { label: 'Sea', href: listHref({}, { mode: 'sea' }), active: filter.mode === 'sea' && !filter.attention },
    { label: 'Air', href: listHref({}, { mode: 'air' }), active: filter.mode === 'air' && !filter.attention },
    {
      label: 'Road',
      href: listHref({}, { mode: 'road' }),
      active: filter.mode === 'road' && !filter.attention,
    },
  ];
  const mobileBody = (
    <>
      <form action="/app/shipments" role="search">
        <SearchInput
          label="Search shipments"
          name="q"
          defaultValue={filter.q ?? ''}
          placeholder="Shipment, B/L, container, customer"
        />
      </form>
      <FilterChips label="Filters" items={chips} />
      <StatGrid>
        <MobileStat
          label="Arriving this week"
          value={k.arriving.total}
          note={`${k.arriving.sea} sea · ${k.arriving.air} air · ${k.arriving.road} road`}
        />
        <MobileStat label="Departing this week" value={k.departing} note="cut-offs tracked" />
        <MobileStat
          label="Documents complete"
          value={k.documentsCompletePercent === null ? '—' : `${k.documentsCompletePercent}%`}
        >
          <div style={{ marginTop: 4 }}>
            <Progress thin value={k.documentsCompletePercent ?? 0} label="Documents complete" />
          </div>
        </MobileStat>
        <MobileStat
          label="Need attention"
          glow={k.needAttention.total > 0}
          value={k.needAttention.total}
          note={`${k.needAttention.missingDocuments} missing · ${k.needAttention.mismatches} mismatches`}
        />
      </StatGrid>
      {filtered || all ? (
        <MobileSection title="Shipments" aside={<span className="mm-meta">{showing}</span>}>
          {list.rows.length === 0 ? (
            <MobileCard>
              <EmptyState action={<Button href="/app/shipments">Clear filters</Button>}>
                No shipment matches these filters.
              </EmptyState>
            </MobileCard>
          ) : (
            <>
              <MobileList>{list.rows.map(mobileItem)}</MobileList>
              {list.page < list.pageCount ? (
                <Button href={listHref(filter, { page: list.page + 1, all })} block>
                  Show more
                </Button>
              ) : null}
            </>
          )}
        </MobileSection>
      ) : (
        <>
          <MobileSection
            title="Needs attention"
            aside={<span className="mm-meta">{`${urgentRows.length} of ${k.active}`}</span>}
          >
            {urgentRows.length === 0 ? (
              <MobileCard>
                <EmptyState>No shipment needs attention right now.</EmptyState>
              </MobileCard>
            ) : (
              <MobileList>{urgentRows.map(mobileItem)}</MobileList>
            )}
          </MobileSection>
          {restRows.length > 0 ? (
            <MobileSection title="On track" link={{ href: listHref({}, { all: true }), label: 'See all' }}>
              <GroupedList>
                {restRows.map((r) => (
                  <Cell
                    key={r.id}
                    href={`/app/shipments/${r.ref}`}
                    chevron={false}
                    title={r.ref}
                    desc={`${modeLabel(r.mode, r.containers, r.packageType, 'short')} · ${routeLabel(r.originName, r.destinationName)} · ${r.keyDate.label}`}
                    value={
                      <Chip tone={r.state.tone} dot>
                        {r.state.short}
                      </Chip>
                    }
                  />
                ))}
              </GroupedList>
            </MobileSection>
          ) : null}
        </>
      )}
    </>
  );

  return (
    <AppScreen
      active="shipments"
      desktop={desktop}
      mobile={{
        title: 'Shipments',
        subtitle: `${k.active.toLocaleString('en-US')} active`,
        actions: (
          <>
            <MobileIconButton
              label="New shipment"
              href="/app/shipments/new"
              icon={<Plus size={18} aria-hidden="true" />}
            />
            <MobileIconButton
              label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
              href="/app/notifications"
              pip={unread > 0}
              icon={<Bell size={18} aria-hidden="true" />}
            />
          </>
        ),
        body: mobileBody,
      }}
    />
  );
}
