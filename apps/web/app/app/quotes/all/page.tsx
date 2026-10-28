import { isRoleInPackage } from '@marsa/core/crew';
import { shortDate } from '@marsa/core/metrics';
import { pipelineRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  Card,
  Chip,
  DataTable,
  EmptyState,
  Input,
  MobileListItem,
  Select,
  type Column,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { cardView, type CardView } from '../_lib/view';

export const metadata: Metadata = { title: 'All quotes' };

// "View all" (02 §2.9): every quote with a status filter and a search over number and customer, newest
// first. Filters live in the URL, so the list works without JavaScript and links can be shared.

const PAGE = 50;

const FILTERS: Array<{ value: pipelineRepo.ListFilter; label: string }> = [
  { value: 'drafted', label: 'Drafted' },
  { value: 'sent', label: 'Sent and followed up' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
  { value: 'expired', label: 'Expired or cancelled' },
];

const TONE = { accent: 'accent', ok: 'ok', warn: 'warn', muted: 'muted' } as const;

export default async function AllQuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { scope } = await requireAppUser('/app/quotes/all');
  const [tenant, now] = await Promise.all([tenantsRepo.getTenant(scope), businessNow(scope)]);
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  const filter = FILTERS.find((f) => f.value === query.filter)?.value ?? 'all';
  const q = query.q?.trim().slice(0, 80) ?? '';
  const page = Math.max(1, Math.min(1000, Number.parseInt(query.page ?? '1', 10) || 1));
  const { rows, total } = await pipelineRepo.listQuotes(scope, {
    filter,
    search: q,
    limit: PAGE,
    offset: (page - 1) * PAGE,
  });
  const cards = rows.map((r) => ({
    card: cardView(r, now, tenant.timezone, tenant.country),
    created: r.createdAt,
  }));
  type Row = (typeof cards)[number];
  const link = (p: number) => {
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (q) params.set('q', q);
    if (p > 1) params.set('page', String(p));
    const s = params.toString();
    return `/app/quotes/all${s ? `?${s}` : ''}`;
  };
  const chip = (c: CardView) => <Chip tone={TONE[c.state.tone]}>{c.state.label}</Chip>;
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: 'Quote',
      mono: true,
      render: ({ card }) => <a href={`/app/quotes/${card.id}`}>{card.number}</a>,
    },
    { key: 'customer', header: 'Customer', render: ({ card }) => card.title },
    { key: 'lane', header: 'Lane', render: ({ card }) => card.lane },
    { key: 'received', header: 'Requested', render: ({ created }) => shortDate(created, tenant.timezone) },
    { key: 'amount', header: 'Amount', align: 'right', render: ({ card }) => card.amount ?? '—' },
    { key: 'status', header: 'Status', render: ({ card }) => chip(card) },
  ];
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filters = (
    <form
      method="get"
      action="/app/quotes/all"
      className="m-cluster"
      style={{ gap: 10 }}
      aria-label="Filters"
    >
      <label className="m-sr" htmlFor="q-filter">
        Status
      </label>
      <Select
        id="q-filter"
        name="filter"
        className="m-select--chip"
        defaultValue={filter === 'all' ? '' : filter}
        placeholder="Status: Any"
        options={FILTERS}
      />
      <label className="m-sr" htmlFor="q-search">
        Quote number or customer
      </label>
      <Input
        id="q-search"
        type="search"
        name="q"
        defaultValue={q}
        placeholder="Quote number or customer"
        style={{ minWidth: 220 }}
      />
      <Button type="submit" variant="secondary">
        Filter
      </Button>
      {filter !== 'all' || q ? (
        <a href="/app/quotes/all" style={{ fontSize: 13, fontWeight: 700 }}>
          Clear
        </a>
      ) : null}
    </form>
  );
  const pager =
    pages > 1 ? (
      <nav className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }} aria-label="Pages">
        {page > 1 ? (
          <Button href={link(page - 1)} variant="ghost" size="sm">
            Previous
          </Button>
        ) : null}
        <span className="m-meta">
          Page {page} of {pages}
        </span>
        {page < pages ? (
          <Button href={link(page + 1)} variant="ghost" size="sm">
            Next
          </Button>
        ) : null}
      </nav>
    ) : null;
  const count = `${total.toLocaleString('en-US')} quote${total === 1 ? '' : 's'}`;
  const empty = <EmptyState>No quote matches these filters.</EmptyState>;
  return (
    <AppScreen
      active="quotes"
      desktop={
        <>
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <div className="m-stack" style={{ gap: 6 }}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/quotes">Quotes</a>
                <span aria-hidden="true">/</span>
                <span>All quotes</span>
              </nav>
              <h1 className="m-h1">All quotes</h1>
              <p className="m-sub">{count}</p>
            </div>
          </div>
          {filters}
          <Card>
            <DataTable
              caption="Quotes"
              rows={cards}
              rowKey={(r) => r.card.id}
              columns={columns}
              empty={empty}
            />
          </Card>
          {pager}
        </>
      }
      mobile={{
        title: 'All quotes',
        subtitle: count,
        back: { href: '/app/quotes', label: 'Quotes' },
        body: (
          <>
            {filters}
            <div className="mm-list">
              {cards.length === 0
                ? empty
                : cards.map(({ card }) => (
                    <MobileListItem
                      key={card.id}
                      href={`/app/quotes/${card.id}`}
                      meta={card.state.label}
                      title={card.title}
                      amount={card.amount}
                      desc={
                        <>
                          <span className="m-mono">{card.number}</span> · {card.lane}
                        </>
                      }
                    />
                  ))}
            </div>
            {pager}
          </>
        ),
      }}
    />
  );
}
