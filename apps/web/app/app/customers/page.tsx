import { formatNumber } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { customersRepo, tenantsRepo } from '@marsa/db';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import {
  Button,
  Card,
  Cell,
  Chip,
  DataTable,
  EmptyState,
  GroupedList,
  MobileIconButton,
  PageHead,
  Plus,
  SearchInput,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { balanceText, lastShipmentText, matchesSearch } from './_lib/view';

export const metadata: Metadata = { title: 'Customers' };

// Customers (02 §2.13, not in the mockups; built in the kit per 08 "Designing the undesigned screens"):
// a light list with what each customer has moving, waiting and owing.

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { user, scope } = await requireAppUser('/app/customers');
  const canAdd = canRecordQuoteOutcome(user);
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  const today = localDateString(now, tenant.timezone);
  const all = await customersRepo.listCustomers(scope, today);
  const rows = all
    .filter((c) => matchesSearch(c, query.q))
    .map((c) => ({
      ...c,
      display: displayOrganizationName(c.name),
      open: balanceText(c.balances, 'openMinor'),
      overdue: balanceText(c.balances, 'overdueMinor'),
      last: lastShipmentText(c.lastShipmentAt, now, tenant.timezone),
    }));
  const search = (size: 'md' | 'lg') => (
    <form action="/app/customers" role="search" aria-label="Customers">
      <SearchInput
        label="Search customers"
        name="q"
        size={size}
        defaultValue={query.q ?? ''}
        placeholder="Customer, city or country"
      />
    </form>
  );
  const empty = query.q ? `No customer matches “${query.q}”.` : 'No customers yet.';
  return (
    <AppScreen
      active={null}
      desktop={
        <>
          <PageHead
            eyebrow="Customers"
            title="Customers"
            sub={`${formatNumber(all.length)} customers. What each one has moving, waiting for a reply and owing.`}
            actions={
              <div className="m-cluster" style={{ gap: 10 }}>
                {search('md')}
                {canAdd ? (
                  <Button href="/app/customers/new" variant="primary">
                    New customer
                  </Button>
                ) : null}
              </div>
            }
          />
          <Card padded={false} className="m-pad">
            <DataTable
              caption="Customers"
              rows={rows}
              rowKey={(r) => r.id}
              empty={<EmptyState>{empty}</EmptyState>}
              columns={[
                {
                  key: 'name',
                  header: 'Customer',
                  wrap: true,
                  render: (r) => (
                    <a href={`/app/customers/${r.id}`} className="qp-plain">
                      {r.display}
                    </a>
                  ),
                },
                {
                  key: 'place',
                  header: 'City',
                  hideBelow: 1200,
                  render: (r) => [r.city, r.country].filter(Boolean).join(', ') || '—',
                },
                {
                  key: 'shipments',
                  header: 'Active shipments',
                  align: 'right',
                  render: (r) => formatNumber(r.activeShipments),
                },
                {
                  key: 'quotes',
                  header: 'Open quotes',
                  hideBelow: 1024,
                  align: 'right',
                  render: (r) => formatNumber(r.openQuotes),
                },
                { key: 'open', header: 'Balance', align: 'right', render: (r) => r.open ?? '—' },
                {
                  key: 'overdue',
                  header: 'Overdue',
                  align: 'right',
                  render: (r) => (r.overdue ? <Chip tone="warn">{r.overdue}</Chip> : '—'),
                },
                { key: 'last', header: 'Last shipment', render: (r) => r.last ?? '—' },
              ]}
            />
          </Card>
        </>
      }
      mobile={{
        title: 'Customers',
        subtitle: tenant.name,
        back: { href: '/app/more', label: 'More' },
        tabBar: true,
        ...(canAdd
          ? {
              actions: (
                <MobileIconButton
                  label="New customer"
                  href="/app/customers/new"
                  className="mm-ib--accent"
                  icon={<Plus size={18} strokeWidth={2.4} aria-hidden="true" />}
                />
              ),
            }
          : {}),
        body: (
          <>
            <h1 className="m-sr">Customers</h1>
            {search('lg')}
            {rows.length === 0 ? (
              <EmptyState>{empty}</EmptyState>
            ) : (
              <GroupedList label="Customers">
                {rows.map((r) => (
                  <Cell
                    key={r.id}
                    href={`/app/customers/${r.id}`}
                    title={r.display}
                    // Each part stays whole when the line wraps beside the Overdue chip ("open" was
                    // left alone on the next line).
                    desc={
                      <>
                        <span className="m-nowrap">
                          {formatNumber(r.activeShipments)} active{' '}
                          {r.activeShipments === 1 ? 'shipment' : 'shipments'}
                        </span>
                        {r.open ? (
                          <>
                            {' · '}
                            <span className="m-nowrap">{r.open} open</span>
                          </>
                        ) : null}
                      </>
                    }
                    value={r.overdue ? <Chip tone="warn">Overdue</Chip> : undefined}
                  />
                ))}
              </GroupedList>
            )}
          </>
        ),
      }}
    />
  );
}
