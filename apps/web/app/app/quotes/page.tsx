import { isRoleInPackage } from '@marsa/core/crew';
import { formatDuration } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { pipelinePeriod } from '@marsa/core/pipeline';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { pipelineRepo, tenantsRepo, liveRepo } from '@marsa/db';
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterMenu,
  IconButton,
  Section,
  Segmented,
  StatusDot,
  TOP_ICON_PROPS,
  type Tone,
} from '@marsa/ui';
import { Plus, Search, Tag } from 'lucide-react';
import type { Metadata } from 'next';
import { LiveRefresh } from '../_components/live-refresh';
import { notFound } from 'next/navigation';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { loadFigures, type QuoteFigures } from './_lib/figures';
import { hasQuoteFilters, parseQuoteQuery, quotesHref, type QuoteQuery } from './_lib/list-query';
import { cardView, deltaText, speedBarWidth, type CardView } from './_lib/view';

export const metadata: Metadata = { title: 'Quotes' };

// Quotes (02 §2.9, design/screens/Quotes and PhoneQuotes): every quote in one list with its views (the open
// ones by stage, the period's won and lost), search and filters in the URL, and beside it the period's
// first reply and win rate and the customers gone quiet. Figures come from the database, never typed in.

/** Rows per page (as on Shipments). */
const PAGE_SIZE = 10;
/** Rows in the phone's "Needs a follow-up". */
const FOLLOW_UPS = 5;
/** Customers gone quiet beside the list; the rest are on Check-ins. */
const QUIET_ROWS = 3;

type View = pipelineRepo.QuoteView;
type Page = pipelineRepo.QuotePage;

/** The design dots: orange waits on you, blue is out with the customer, green won. */
function tone(card: CardView): Tone {
  return card.column === 'sent' ? 'info' : card.state.tone;
}

function rangeText(list: Page): string {
  if (list.total === 0) return 'No quotes';
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  return `${first.toLocaleString('en-US')}–${last.toLocaleString('en-US')} of ${list.total.toLocaleString('en-US')}`;
}

/** "October: 386 requests · median first reply 14 min · win rate 27%", the figures set off. */
function Summary({ f }: { f: QuoteFigures }) {
  return (
    <span className="meta">
      {f.period.label}: <span className="num">{f.requests.toLocaleString('en-US')}</span> requests · median
      first reply{' '}
      <span className="num">{f.medianSeconds === null ? 'none yet' : formatDuration(f.medianSeconds)}</span> ·
      win rate <span className="num">{f.winRate === null ? 'none decided' : `${f.winRate}%`}</span>
    </span>
  );
}

function Figures({ f, query }: { f: QuoteFigures; query: QuoteQuery }) {
  const best = Math.max(0, ...f.speed.map((b) => b.percent ?? 0)) || null;
  const delta = deltaText(f.winRateDelta, ' points', f.period.previousLabel);
  return (
    <Section
      title={f.period.label}
      action={
        <Segmented
          label="Period"
          value={f.period.kind}
          options={[
            { value: 'week', label: 'Week', href: quotesHref(query, { period: 'week' }) },
            { value: 'month', label: 'Month', href: quotesHref(query, { period: 'month' }) },
          ]}
        />
      }
    >
      <div className="panel">
        <div className="kpi">
          <span className="meta">Median first reply</span>
          <div className="kpi-line start">
            <span className="num kpi-value">
              {f.medianSeconds === null ? 'No replies yet' : formatDuration(f.medianSeconds)}
            </span>
            {f.baselineSeconds !== null ? (
              <span className="meta num">
                was {formatDuration(f.baselineSeconds)}
                <span className="sr-only"> before Marsa</span>
              </span>
            ) : null}
          </div>
        </div>
        <div className="kpi">
          <span className="meta">Win rate</span>
          <div className="kpi-line start">
            <span className="num kpi-value">{f.winRate === null ? 'None decided' : `${f.winRate}%`}</span>
            {delta ? (
              <span
                className={`num stat-delta ${(f.winRateDelta ?? 0) < 0 ? 'c-crit' : (f.winRateDelta ?? 0) > 0 ? 'c-ok' : 'c-muted'}`}
              >
                {delta}
              </span>
            ) : null}
          </div>
        </div>
        <div className="kpi">
          <span className="meta">Win rate by reply speed</span>
          <div className="speed">
            {f.speed.map((band) => (
              <SpeedRow key={band.key} label={band.label} percent={band.percent} best={best} />
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

function SpeedRow({ label, percent, best }: { label: string; percent: number | null; best: number | null }) {
  return (
    <>
      <span>{label}</span>
      <div
        className="meter"
        role="img"
        aria-label={percent === null ? `${label}: not enough data` : `${label}: ${percent}% won`}
      >
        <b
          className={percent !== null && percent === best ? 'best' : undefined}
          style={{ width: `${speedBarWidth(percent, best)}%` }}
        />
      </div>
      <span className="num">{percent === null ? '—' : `${percent}%`}</span>
    </>
  );
}

function Quiet({ f }: { f: QuoteFigures }) {
  if (f.quiet.length === 0) return null;
  return (
    <Section
      title="Customers gone quiet"
      action={
        <a href="/app/quotes/checkins" className="meta num" aria-label={`All ${f.quiet.length} check-ins`}>
          {f.quiet.length}
        </a>
      }
    >
      <div className="panel">
        {f.quiet.slice(0, QUIET_ROWS).map((r) => (
          <div key={r.id} className="kpi roomy">
            <div className="kpi-line nowrap">
              <b className="kpi-name">{r.name}</b>
              {r.ready ? <Badge tone="ok">Check-in ready</Badge> : null}
            </div>
            <span className="meta num">
              Usually {r.usually} · last shipment {r.lastShipment}
            </span>
            {r.ready ? (
              <div>
                <Button size="sm" href={`/app/quotes/checkins#${r.id}`}>
                  Review check-in
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </Section>
  );
}

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseQuoteQuery(await searchParams);
  const { scope, user } = await requireAppUser('/app/quotes');
  const canAct = canRecordQuoteOutcome(user);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  // Quotes are part of the Growth package (Pricing Officer); hidden from the nav otherwise (02 §2.3).
  if (!isRoleInPackage('pricing_officer', tenant.package)) notFound();
  const tz = tenant.timezone;
  const period = pipelinePeriod(query.period, now, tz);
  const desktopView: View = query.view ?? 'all';
  const phoneView: View = query.view ?? 'waiting';
  // The open quotes are read once: the counts and each list of open quotes come from them.
  const open = await pipelineRepo.openCards(scope, query.filter);
  const list = (view: View, page: number, pageSize: number) =>
    pipelineRepo.listQuotes(scope, {
      view,
      period: period.current,
      filter: query.filter,
      page,
      pageSize,
      open,
    });
  const [figures, counts, customers, desktopList, phoneList, followUps] = await Promise.all([
    loadFigures(scope, {
      kind: query.period,
      now,
      timeZone: tz,
      rules,
      withCheckins: isRoleInPackage('sales_coordinator', tenant.package),
    }),
    pipelineRepo.viewCounts(scope, { period: period.current, filter: query.filter, open }),
    pipelineRepo.customerOptions(scope),
    list(desktopView, query.page, PAGE_SIZE),
    phoneView === desktopView ? null : list(phoneView, query.page, PAGE_SIZE),
    phoneView === 'followed_up' ? null : list('followed_up', 1, FOLLOW_UPS),
  ]);
  const view = (p: Page) => p.rows.map((r) => cardView(r, now, tz, tenant.country));
  const filtered = hasQuoteFilters(query.filter);
  // No quote in the period at all: views, search, filters and pager describe nothing.
  const nothingYet = !filtered && counts.all === 0;
  const inPeriod = period.kind === 'month' ? `in ${period.label}` : 'this week';

  const views: Array<{ key: View; label: string; short?: string; count?: number }> = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'waiting', label: 'Waiting for approval', short: 'Waiting', count: counts.waiting },
    { key: 'sent', label: 'Sent', count: counts.sent },
    { key: 'followed_up', label: 'Followed up', count: counts.followed_up },
    { key: 'won', label: `Won ${inPeriod}`, short: 'Won', count: counts.won },
    { key: 'lost', label: `Lost ${inPeriod}`, short: 'Lost', count: counts.lost },
    { key: 'expired', label: 'Expired' },
  ];

  const empty = (
    <EmptyState
      icon={<Tag size={18} strokeWidth={1.8} aria-hidden />}
      title={filtered ? 'No quote matches these filters' : 'No quotes here yet'}
      action={
        filtered ? (
          <Button
            size="sm"
            href={quotesHref(query, { mode: undefined, customerId: undefined, search: undefined })}
          >
            Clear filters
          </Button>
        ) : undefined
      }
    >
      {filtered
        ? 'Search looks in quote numbers, customer names and the places on the route.'
        : 'The Pricing Officer drafts a quote as soon as a request arrives in the quotes mailbox.'}
    </EmptyState>
  );

  const lostNote =
    figures.lostSummary && (desktopView === 'lost' || phoneView === 'lost') ? (
      <p className="meta list-note">{`${counts.lost} lost ${inPeriod}. ${figures.lostSummary}.`}</p>
    ) : null;

  const desktop = (
    <>
      <header className="list-head">
        <div className="list-title">
          <h1 className="h1 sm">Quotes</h1>
          <Summary f={figures} />
        </div>
        <div className="cluster" style={{ gap: 8 }}>
          <Button href="/app/suppliers" variant="secondary">
            Supplier scorecard
          </Button>
          <Button href="/app/advisories" variant="secondary">
            Carrier advisories
          </Button>
          {canAct ? (
            <Button href="/app/quotes/new" variant="primary">
              <Plus size={15} strokeWidth={1.8} aria-hidden />
              New quote
            </Button>
          ) : null}
        </div>
      </header>
      {nothingYet ? null : (
        <>
          <nav className="tabs list-tabs" aria-label="Views">
            {views.map((v) => {
              const on = v.key === desktopView;
              return (
                <a
                  key={v.key}
                  href={quotesHref(query, { view: v.key === 'all' ? null : v.key })}
                  className={on ? 'on' : undefined}
                  aria-current={on ? 'page' : undefined}
                >
                  {v.label}
                  {v.count !== undefined ? (
                    <>
                      {' '}
                      <span>{v.count.toLocaleString('en-US')}</span>
                    </>
                  ) : null}
                </a>
              );
            })}
          </nav>
        </>
      )}
      <div className="list-cols">
        <div className="list-main">
          {nothingYet ? null : (
            <>
              <div className="list-bar">
                <form action="/app/quotes" role="search" className="list-search narrow">
                  <label className="field">
                    <Search size={14} strokeWidth={1.8} aria-hidden="true" />
                    <span className="sr-only">Search quotes</span>
                    <input
                      type="search"
                      name="q"
                      defaultValue={query.filter.search ?? ''}
                      placeholder="Quote, customer, route"
                    />
                  </label>
                  {query.view ? <input type="hidden" name="view" value={query.view} /> : null}
                  {query.filter.mode ? <input type="hidden" name="mode" value={query.filter.mode} /> : null}
                  {query.filter.customerId ? (
                    <input type="hidden" name="customer" value={query.filter.customerId} />
                  ) : null}
                  {query.period === 'week' ? <input type="hidden" name="period" value="week" /> : null}
                </form>
                <FilterMenu
                  label="Mode"
                  options={[
                    { label: 'Any mode', href: quotesHref(query, { mode: undefined }), active: false },
                    ...(['sea', 'air', 'road'] as const).map((m) => ({
                      label: m === 'sea' ? 'Sea' : m === 'air' ? 'Air' : 'Road',
                      href: quotesHref(query, { mode: m }),
                      active: query.filter.mode === m,
                    })),
                  ]}
                />
                <FilterMenu
                  label="Customer"
                  options={[
                    {
                      label: 'Any customer',
                      href: quotesHref(query, { customerId: undefined }),
                      active: false,
                    },
                    ...customers.map((c) => ({
                      label: displayOrganizationName(c.name),
                      href: quotesHref(query, { customerId: c.id }),
                      active: query.filter.customerId === c.id,
                    })),
                  ]}
                />
              </div>
            </>
          )}
          {desktopView === 'lost' ? lostNote : null}
          <section aria-label="Quote list" className="list-table two-line">
            <DataTable
              caption="Quotes"
              bare={nothingYet}
              density="roomy"
              rows={view(desktopList)}
              rowKey={(c) => c.id}
              rowHref={(c) => c.href}
              empty={empty}
              columns={[
                {
                  key: 'customer',
                  header: 'Customer',
                  render: (c) => (
                    <span className="who">
                      <b>{c.title}</b>
                      <span className="num">{c.sub}</span>
                    </span>
                  ),
                },
                {
                  key: 'route',
                  header: 'Route',
                  render: (c) => (
                    <>
                      {c.route}
                      {c.mode ? <span className="c-muted"> · {c.mode}</span> : null}
                    </>
                  ),
                },
                {
                  key: 'price',
                  header: 'Best price',
                  align: 'right',
                  strong: true,
                  render: (c) => <span className="num">{c.amount ?? '—'}</span>,
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (c) => <StatusDot tone={tone(c)}>{c.stateLine}</StatusDot>,
                },
                { key: 'who', header: 'Handled by', hideNarrow: true, render: (c) => c.handledBy },
                {
                  key: 'updated',
                  header: 'Last update',
                  render: (c) => <span className="num">{c.updated}</span>,
                },
              ]}
            />
          </section>
          {nothingYet ? null : (
            <>
              <footer className="list-foot">
                <span className="meta num">{rangeText(desktopList)}</span>
                <div className="cluster" style={{ gap: 6 }}>
                  <Button
                    size="sm"
                    href={
                      desktopList.page > 1 ? quotesHref(query, { page: desktopList.page - 1 }) : undefined
                    }
                    disabled={desktopList.page <= 1}
                    disabledReason="This is the first page"
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    href={
                      desktopList.page < desktopList.pageCount
                        ? quotesHref(query, { page: desktopList.page + 1 })
                        : undefined
                    }
                    disabled={desktopList.page >= desktopList.pageCount}
                    disabledReason="This is the last page"
                  >
                    Next
                  </Button>
                </div>
              </footer>
            </>
          )}
        </div>
        <div className="list-aside">
          <Figures f={figures} query={query} />
          <Quiet f={figures} />
        </div>
      </div>
    </>
  );

  const phoneRows = view(phoneList ?? desktopList);
  const phonePage = phoneList ?? desktopList;
  const item = (c: CardView, amount: boolean) => (
    <a key={c.id} href={c.href} className="item item-col">
      <span className="item-top">
        <span className="item-title">{c.title}</span>
        {amount && c.amount ? <span className="num item-amt">{c.amount}</span> : null}
      </span>
      <span className="meta num">{c.lane}</span>
      <StatusDot tone={tone(c)} className="tinted">
        {c.stateLine}
      </StatusDot>
    </a>
  );
  const phoneTabs = views.filter((v) => v.short !== undefined || v.key === 'sent');
  const mobileBody = (
    <>
      <h1 className="sr-only">Quotes</h1>
      <dl className="facts trio" aria-label={period.label}>
        <div>
          <dt>Requests</dt>
          <dd>{figures.requests.toLocaleString('en-US')}</dd>
        </div>
        <div>
          <dt>First reply</dt>
          <dd>{figures.medianSeconds === null ? '—' : formatDuration(figures.medianSeconds)}</dd>
        </div>
        <div>
          <dt>Win rate</dt>
          <dd>{figures.winRate === null ? '—' : `${figures.winRate}%`}</dd>
        </div>
      </dl>
      {nothingYet ? null : (
        <>
          <nav className="tabs full" aria-label="Quote status">
            {phoneTabs.map((v) => {
              const on = v.key === phoneView;
              return (
                <a
                  key={v.key}
                  href={quotesHref(query, { view: v.key })}
                  className={on ? 'on' : undefined}
                  aria-current={on ? 'page' : undefined}
                >
                  {v.short ?? v.label} <span>{(v.count ?? 0).toLocaleString('en-US')}</span>
                </a>
              );
            })}
          </nav>
        </>
      )}
      {phoneView === 'lost' ? lostNote : null}
      {phoneRows.length === 0 ? (
        <div className="group">{empty}</div>
      ) : (
        <section className="group" aria-label="Quote list">
          {phoneRows.map((c) => item(c, true))}
        </section>
      )}
      {phonePage.page < phonePage.pageCount ? (
        <Button href={quotesHref(query, { view: phoneView, page: phonePage.page + 1 })} block>
          Show more
        </Button>
      ) : null}
      {followUps && followUps.total > 0 ? (
        <Section title="Needs a follow-up">
          <div className="group">{view(followUps).map((c) => item(c, false))}</div>
        </Section>
      ) : null}
      {figures.quiet.length > 0 ? (
        <Section title="Customers gone quiet">
          <div className="group">
            {figures.quiet.slice(0, QUIET_ROWS).map((r) => (
              <a key={r.id} href={`/app/quotes/checkins#${r.id}`} className="item">
                <span className="row-main">
                  <span className="item-title">{r.name}</span>
                  <span className="meta num">
                    Usually {r.usually} · last {r.lastShipment}
                  </span>
                </span>
                <span className="item-act">Check-in</span>
              </a>
            ))}
          </div>
        </Section>
      ) : null}
      <Button href={quotesHref(query, { view: 'all' })} block>
        All quotes
      </Button>
    </>
  );

  // B280: the list follows the live stream.
  const after = await liveRepo.lastEventId(scope);
  return (
    <>
      <LiveRefresh after={after} />
      <AppScreen
        active="quotes"
        mainClassName="flush"
        desktop={desktop}
        mobile={{
          title: 'Quotes',
          subtitle: period.label,
          // Quotes opens from More on a phone (design/screens/PhoneQuotes): back to it, no tab bar.
          back: { href: '/app/more', label: 'More' },
          ...(canAct
            ? {
                actions: (
                  <IconButton
                    touch
                    href="/app/quotes/new"
                    label="New quote"
                    icon={<Plus {...TOP_ICON_PROPS} />}
                  />
                ),
              }
            : {}),
          body: mobileBody,
        }}
      />
    </>
  );
}
