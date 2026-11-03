import { isRoleInPackage } from '@marsa/core/crew';
import { formatNumber } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { canRecordQuoteOutcome, seesFinancials } from '@marsa/core/roles';
import { localDateString, localParts, zonedTime } from '@marsa/core/time';
import { customersRepo, salesRepo, shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  DataTable,
  EmptyState,
  FilterMenu,
  IconButton,
  IconTile,
  StatusDot,
  TOP_ICON_PROPS,
} from '@marsa/ui';
import { Clock, Plus, Search, Users } from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { dotTone } from '../_components/tones';
import { AppScreen } from '../_shell/screen';
import {
  customersHref,
  hasCustomerFilters,
  parseCustomerQuery,
  type CustomerQuery,
  type CustomerView,
} from './_lib/list-query';
import {
  balanceText,
  customerListPage,
  customerNote,
  lastShipmentText,
  wonText,
  type CustomerListPage,
  type CustomerNote,
} from './_lib/view';

export const metadata: Metadata = { title: 'Customers' };

// Customers (02 §2.13, design/screens/Customers): every customer with what is moving, what they quote and
// win, what they owe and the one thing worth knowing, the customers gone quiet above them. Views, search,
// filters and the page live in the URL. Every figure comes from the database.

/** Rows per page (as on Quotes and Invoices). */
const PAGE_SIZE = 10;
/** Names written out in the gone-quiet line; the rest are counted. */
const QUIET_NAMED = 3;

type RowView = customersRepo.CustomerRow & {
  href: string;
  display: string;
  quiet: boolean;
  note: CustomerNote | null;
  balance: string | null;
  won: string | null;
  last: string | null;
};

const VIEWS: Array<{ key: CustomerView; label: string; counted: boolean }> = [
  { key: 'all', label: 'All', counted: true },
  { key: 'shipping', label: 'Shipping now', counted: false },
  { key: 'quiet', label: 'Gone quiet', counted: true },
  { key: 'rules', label: 'Own margin rules', counted: true },
];

function rangeText(list: CustomerListPage<RowView>): string {
  if (list.total === 0) return 'No customers';
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  return `${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(list.total)}`;
}

/** "A, B and C", or "A, B, C and 2 more". */
function namesText(names: string[]): string {
  const shown = names.slice(0, QUIET_NAMED);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : (shown[0] ?? '');
}

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const parsed = parseCustomerQuery(await searchParams);
  const { user, scope } = await requireAppUser('/app/customers');
  const canAdd = canRecordQuoteOutcome(user);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  // Balances follow the money setting, as on the customer page: no column, filter or overdue note.
  const seesMoney = seesFinancials(user, rules.display.showFinancialsToOperations);
  const query: CustomerQuery = seesMoney
    ? parsed
    : { ...parsed, filter: { ...parsed.filter, balance: undefined } };
  const tz = tenant.timezone;
  const yearStart = zonedTime(`${localParts(now, tz).year}-01-01`, '00:00', tz);
  const [customers, checkins, attention] = await Promise.all([
    customersRepo.listCustomers(scope, { today: localDateString(now, tz), yearStart }),
    salesRepo.openCheckins(scope),
    shipmentViewsRepo.listRows(scope, {
      filter: { attention: true },
      pageSize: Number.MAX_SAFE_INTEGER,
      now,
      timeZone: tz,
    }),
  ]);
  // Rows come most urgent first: the first per customer is the one its note names.
  const urgent = new Map<string, (typeof attention.rows)[number]>();
  for (const r of attention.rows) if (r.customerId && !urgent.has(r.customerId)) urgent.set(r.customerId, r);
  const quiet = new Map(checkins.map((c) => [c.organizationId, c]));

  const all: RowView[] = customers.map((c) => {
    const sh = urgent.get(c.id);
    const checkin = quiet.get(c.id);
    return {
      ...c,
      href: `/app/customers/${c.id}`,
      display: displayOrganizationName(c.name),
      quiet: checkin !== undefined,
      note: customerNote(
        {
          shipment: sh
            ? {
                ref: sh.ref,
                label: sh.state.label,
                tone: dotTone(sh.state.tone),
                urgency: sh.state.urgency ?? 9,
              }
            : null,
          quoteInProgress: c.quoteInProgress,
          followupDrafted: c.followupDrafted,
          overdue: seesMoney ? balanceText(c.balances, 'overdueMinor') : null,
          quiet: checkin ? { usually: checkin.usually } : null,
        },
        now,
        tz,
      ),
      balance: seesMoney ? balanceText(c.balances, 'openMinor') : null,
      won: wonText(c.wonThisYear, c.quotesThisYear),
      last: lastShipmentText(c.lastShipmentAt, now, tz),
    };
  });
  const list = customerListPage(all, query, PAGE_SIZE);
  const filtered = hasCustomerFilters(query.filter);
  // No customer at all: views, search, filters and pager describe nothing yet.
  const nothingYet = customers.length === 0;
  const terms = [...new Set(customers.map((c) => c.paymentTermsDays ?? 0))].sort((a, b) => a - b);
  const quietNames = checkins.map((c) => displayOrganizationName(c.name));
  const checkinsHref = isRoleInPackage('sales_coordinator', tenant.package) ? '/app/quotes/checkins' : null;

  const clear = customersHref(query, { search: undefined, terms: undefined, balance: undefined });
  const empty = (
    <EmptyState
      icon={<Users size={18} strokeWidth={1.8} aria-hidden />}
      title={
        filtered
          ? 'No customer matches these filters'
          : query.view === 'all'
            ? 'No customers yet'
            : query.view === 'quiet'
              ? 'No regular customer has gone quiet'
              : query.view === 'rules'
                ? 'No customer has margin rules of their own'
                : 'No customer is shipping right now'
      }
      action={
        filtered ? (
          <Button size="sm" href={clear}>
            Clear filters
          </Button>
        ) : undefined
      }
    >
      {filtered
        ? 'Search looks in company names, contacts and email addresses.'
        : query.view === 'all'
          ? 'The Operations Coordinator adds customers from the emails they send.'
          : query.view === 'quiet'
            ? 'The Sales Coordinator looks for quiet customers every Monday.'
            : query.view === 'rules'
              ? 'Every quote uses the company-wide margin.'
              : null}
    </EmptyState>
  );

  const quietBanner = (phone: boolean) =>
    checkins.length === 0 ? null : (
      <section className={phone ? 'cu-quiet-m' : 'cu-quiet'} aria-label="Customers gone quiet">
        <div className="cu-quiet-main">
          <IconTile tone="warn">
            <Clock size={15} strokeWidth={1.8} />
          </IconTile>
          <div className="stack" style={{ gap: 1, minWidth: 0 }}>
            <span className="cu-quiet-title">
              <span className="num">{formatNumber(checkins.length)}</span> regular customer
              {checkins.length === 1 ? ' has' : 's have'} gone quiet
            </span>
            <span className="meta">{namesText(quietNames)}. The Sales Coordinator prepared check-ins.</span>
          </div>
        </div>
        {checkinsHref ? (
          <Button size={phone ? undefined : 'sm'} href={checkinsHref} block={phone}>
            Review check-ins
          </Button>
        ) : null}
      </section>
    );

  const searchForm = (lg: boolean) => (
    <form action="/app/customers" role="search" className={lg ? 'list-search lg' : 'list-search'}>
      <label className={lg ? 'field lg' : 'field'}>
        <Search size={lg ? 17 : 14} strokeWidth={1.8} aria-hidden="true" />
        <span className="sr-only">Search customers</span>
        <input
          type="search"
          name="q"
          defaultValue={query.filter.search ?? ''}
          placeholder="Company, contact or email"
        />
      </label>
      {query.view !== 'all' ? <input type="hidden" name="view" value={query.view} /> : null}
      {query.filter.terms !== undefined ? (
        <input type="hidden" name="terms" value={query.filter.terms} />
      ) : null}
      {query.filter.balance ? <input type="hidden" name="balance" value={query.filter.balance} /> : null}
    </form>
  );

  const pager = (
    <div className="cluster" style={{ gap: 6 }}>
      <Button
        size="sm"
        href={list.page > 1 ? customersHref(query, { page: list.page - 1 }) : undefined}
        disabled={list.page <= 1}
        disabledReason="This is the first page"
      >
        Previous
      </Button>
      <Button
        size="sm"
        href={list.page < list.pageCount ? customersHref(query, { page: list.page + 1 }) : undefined}
        disabled={list.page >= list.pageCount}
        disabledReason="This is the last page"
      >
        Next
      </Button>
    </div>
  );

  const desktop = (
    <>
      <header className="list-head">
        <div className="list-title">
          <h1 className="h1 sm">Customers</h1>
          <span className="meta num">
            {formatNumber(customers.length)} compan{customers.length === 1 ? 'y' : 'ies'}
          </span>
        </div>
        {canAdd ? (
          <Button variant="primary" href="/app/customers/new">
            <Plus size={14} strokeWidth={2} aria-hidden="true" />
            Add customer
          </Button>
        ) : null}
      </header>
      {quietBanner(false)}
      {nothingYet ? null : (
        <>
          <ViewTabs query={query} counts={list.counts} />
          <div className="list-bar">
            {searchForm(false)}
            <FilterMenu
              label="Payment terms"
              options={[
                { label: 'Any terms', href: customersHref(query, { terms: undefined }), active: false },
                ...terms.map((t) => ({
                  label: t === 0 ? 'Not set' : `${t} days`,
                  href: customersHref(query, { terms: t }),
                  active: query.filter.terms === t,
                })),
              ]}
            />
            {seesMoney ? (
              <FilterMenu
                label="Balance due"
                options={[
                  { label: 'Any balance', href: customersHref(query, { balance: undefined }), active: false },
                  {
                    label: 'Owes money',
                    href: customersHref(query, { balance: 'owing' }),
                    active: query.filter.balance === 'owing',
                  },
                  {
                    label: 'Overdue',
                    href: customersHref(query, { balance: 'overdue' }),
                    active: query.filter.balance === 'overdue',
                  },
                ]}
              />
            ) : null}
          </div>
        </>
      )}
      <section aria-label="Customer list" className="list-table">
        <DataTable
          caption="Customers"
          bare={nothingYet}
          rows={list.rows}
          rowKey={(r) => r.id}
          rowHref={(r) => r.href}
          empty={empty}
          columns={[
            { key: 'name', header: 'Customer', strong: true, render: (r) => r.display },
            {
              key: 'shipments',
              header: 'Open shipments',
              align: 'right',
              render: (r) => <span className="num">{formatNumber(r.activeShipments)}</span>,
            },
            {
              key: 'quotes',
              header: 'Quotes this year',
              align: 'right',
              render: (r) => <span className="num">{formatNumber(r.quotesThisYear)}</span>,
            },
            {
              key: 'won',
              header: 'Won',
              align: 'right',
              render: (r) => <span className="num">{r.won ?? '—'}</span>,
            },
            ...(seesMoney
              ? [
                  {
                    key: 'balance',
                    header: 'Balance due',
                    align: 'right' as const,
                    render: (r: RowView) => <span className="num">{r.balance ?? '—'}</span>,
                  },
                ]
              : []),
            {
              key: 'last',
              header: 'Last shipment',
              render: (r) => <span className="num">{r.last ?? 'None yet'}</span>,
            },
            {
              key: 'note',
              header: 'Notes',
              render: (r) => (r.note ? <StatusDot tone={r.note.tone}>{r.note.text}</StatusDot> : null),
            },
          ]}
        />
      </section>
      {nothingYet ? null : (
        <>
          <footer className="list-foot">
            <span className="meta num">{rangeText(list)}</span>
            {pager}
          </footer>
        </>
      )}
    </>
  );

  // The phone shows the first three views; Own margin rules is a desk question.
  const phoneBody = (
    <>
      <h1 className="sr-only">Customers</h1>
      {nothingYet ? null : (
        <>
          {searchForm(true)}
          <nav className="seg full nowrap" aria-label="Customer views">
            {VIEWS.filter((v) => v.key !== 'rules').map((v) => {
              const on = v.key === query.view;
              return (
                <a
                  key={v.key}
                  href={customersHref(query, { view: v.key })}
                  className={on ? 'on' : undefined}
                  aria-current={on ? 'page' : undefined}
                >
                  {v.key === 'shipping' ? 'Shipping' : v.label}
                  {v.counted ? (
                    <>
                      {' '}
                      <span className="num">{formatNumber(list.counts[v.key])}</span>
                    </>
                  ) : null}
                </a>
              );
            })}
          </nav>
        </>
      )}
      {query.view === 'all' ? quietBanner(true) : null}
      {list.rows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <section className="group" aria-label="Customer list">
          {list.rows.map((r) => (
            <a key={r.id} href={r.href} className="item item-col">
              <span className="item-top">
                <span className="item-title">{r.display}</span>
                {r.balance ? <span className="num item-amt">{r.balance}</span> : null}
              </span>
              <span className="meta num">
                {formatNumber(r.activeShipments)} open shipment{r.activeShipments === 1 ? '' : 's'}
                {r.last ? ` · last ${r.last.toLowerCase()}` : ''}
              </span>
              {r.note ? (
                <StatusDot tone={r.note.tone} className="tinted">
                  {r.note.text}
                </StatusDot>
              ) : null}
            </a>
          ))}
        </section>
      )}
      {list.page < list.pageCount ? (
        <Button href={customersHref(query, { page: list.page + 1 })} block>
          Show more
        </Button>
      ) : null}
    </>
  );

  return (
    <AppScreen
      active="customers"
      mainClassName="flush"
      desktop={desktop}
      mobile={{
        title: 'Customers',
        subtitle: `${formatNumber(customers.length)} companies`,
        // Customers opens from More on a phone: back to it, no tab bar (as Quotes).
        back: { href: '/app/more', label: 'More' },
        ...(canAdd
          ? {
              actions: (
                <IconButton
                  touch
                  href="/app/customers/new"
                  label="Add customer"
                  icon={<Plus {...TOP_ICON_PROPS} />}
                />
              ),
            }
          : {}),
        body: phoneBody,
      }}
    />
  );
}

function ViewTabs({ query, counts }: { query: CustomerQuery; counts: Record<CustomerView, number> }) {
  return (
    <nav className="tabs list-tabs" aria-label="Views">
      {VIEWS.map((v) => {
        const on = v.key === query.view;
        return (
          <a
            key={v.key}
            href={customersHref(query, { view: v.key })}
            className={on ? 'on' : undefined}
            aria-current={on ? 'page' : undefined}
          >
            {v.label}
            {v.counted ? (
              <>
                {' '}
                <span>{formatNumber(counts[v.key])}</span>
              </>
            ) : null}
          </a>
        );
      })}
    </nav>
  );
}
