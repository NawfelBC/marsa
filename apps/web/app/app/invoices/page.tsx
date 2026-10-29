import { formatMoney, formatNumber } from '@marsa/core/format';
import { localDay, untilReal } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { metrics, supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  DataTable,
  EmptyState,
  FilterMenu,
  IconTile,
  Section,
  Segmented,
  StatusDot,
} from '@marsa/ui';
import { Check, ReceiptText, Search } from 'lucide-react';
import type { Metadata } from 'next';
import { businessNow, clock } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../_shell/screen';
import { loadFigures, type InvoiceFigures } from './_lib/figures';
import {
  hasInvoiceFilters,
  invoicesHref,
  parseInvoiceQuery,
  receivedFrom,
  type InvoiceQuery,
} from './_lib/list-query';
import {
  breakdown,
  issueNote,
  issueOf,
  receivedShort,
  receivedText,
  STATUS_LINE,
  waitingFor,
  type Tone,
} from './_lib/view';
import { noticeFor } from './_lib/notice';
import { ApproveBatchButton, UploadInvoiceButton } from './forms';

export const metadata: Metadata = { title: 'Supplier invoices' };

// Supplier invoices (02 §2.8, design/screens/Invoices and PhoneInvoices): every invoice in one list with
// its views (what needs review, what is ready to post, what was posted), search and filters in the URL,
// today's clean invoices as one batch to approve, and the period's figures beside it. Every figure comes
// from the database; every amount from code.

/** Rows per page (as on Quotes). */
const PAGE_SIZE = 10;

type View = supplierInvoicesRepo.InvoiceView;
type Row = supplierInvoicesRepo.InvoiceRow;

interface RowView {
  id: string;
  href: string;
  supplier: string;
  /** "INV-20931 · KCS-10305". */
  ref: string;
  number: string;
  issue: { text: string; tone: Tone };
  note: string | null;
  received: string;
  receivedShort: string;
  amount: string;
  /** "Review" when it waits for your decision; "Waiting for supplier" once sent back. */
  waiting: string | null;
  decide: boolean;
}

const ISSUES = [
  { value: 'totals', label: "Total doesn't match" },
  { value: 'vat', label: 'VAT or tax number' },
  { value: 'duplicate', label: 'Possible duplicate' },
  { value: 'above_quote', label: 'Above the quoted cost' },
] as const;

const RECEIVED_LABEL = { today: 'Today', week: 'Last 7 days', month: 'This month' } as const;

function rangeText(list: supplierInvoicesRepo.InvoicePage): string {
  if (list.total === 0) return 'No invoices';
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  return `${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(list.total)}`;
}

function Figures({ f, query }: { f: InvoiceFigures; query: InvoiceQuery }) {
  const { stats } = f;
  return (
    <Section
      title={f.label}
      action={
        <Segmented
          label="Period"
          value={f.period}
          options={[
            { value: 'today', label: 'Today', href: invoicesHref(query, { period: 'today' }) },
            { value: 'month', label: 'Month', href: invoicesHref(query, { period: 'month' }) },
            { value: 'quarter', label: 'Quarter', href: invoicesHref(query, { period: 'quarter' }) },
          ]}
        />
      }
    >
      <div className="panel">
        <div className="kpi">
          <span className="meta">Money flagged before it was paid</span>
          <span className="num kpi-value lg">{formatMoney(stats.moneyFlaggedMinor, f.base)}</span>
        </div>
        <div className="kpi pair">
          <span>Invoices checked</span>
          <span className="num">{formatNumber(stats.checked)}</span>
          <span className="meta">
            From {formatNumber(stats.suppliers)} supplier{stats.suppliers === 1 ? '' : 's'}
          </span>
        </div>
        <div className="kpi pair">
          <span>Posted to {f.accounting}</span>
          <span className="num">{formatNumber(stats.posted)}</span>
        </div>
        <div className="kpi pair">
          <span>Flagged for review</span>
          <span className="num">{formatNumber(stats.flagged)}</span>
          {stats.flagged > 0 ? <span className="meta num">{breakdown(stats.flaggedByCategory)}</span> : null}
        </div>
        <div className="kpi pair">
          <span>VAT at risk</span>
          <span className="num">{formatMoney(stats.vatAtRiskMinor, f.base)}</span>
          <span className="meta">Missing or invalid supplier tax numbers</span>
        </div>
      </div>
    </Section>
  );
}

/** Today's clean invoices as one batch (D8): approve it, or open the list of them. */
function Batch({
  f,
  query,
  actingAs,
  phone = false,
}: {
  f: InvoiceFigures;
  query: InvoiceQuery;
  actingAs: string | null;
  phone?: boolean;
}) {
  const { ready } = f;
  if (ready.count === 0) return null;
  const total = formatMoney(ready.totalMinor, f.base);
  const approve = ready.batchApprovalId ? (
    <Button
      variant="primary"
      size={phone ? 'lg' : undefined}
      href={`/app/approvals/${ready.batchApprovalId}`}
    >
      Approve batch
    </Button>
  ) : (
    <ApproveBatchButton
      count={ready.count}
      total={total}
      accounting={f.accounting}
      actingAs={actingAs}
      {...(phone ? { size: 'lg' as const } : {})}
    />
  );
  const when = ready.batchApprovalId
    ? "Today's batch waits for your approval"
    : `Posted to ${f.accounting} in today's ${f.batchTime} batch once approved`;
  if (phone)
    return (
      <section className="iv-batch-m" aria-label="Ready to post">
        <IconTile tone="ok">
          <Check size={16} strokeWidth={2} />
        </IconTile>
        <span className="row-main">
          <span className="item-title">
            <span className="num">{formatNumber(ready.count)}</span> ready to post
          </span>
          <span className="meta num">{total} · all checks passed</span>
        </span>
        {approve}
      </section>
    );
  return (
    <section className="iv-batch" aria-label="Ready to post">
      <div className="iv-batch-main">
        <span className="iv-batch-ico" aria-hidden="true">
          <Check size={15} strokeWidth={2} />
        </span>
        <div className="stack" style={{ gap: 1 }}>
          <span className="iv-batch-title">
            <span className="num">{formatNumber(ready.count)}</span> invoice{ready.count === 1 ? '' : 's'}{' '}
            passed every check · <span className="num">{total}</span>
          </span>
          <span className="meta">{when}</span>
        </div>
      </div>
      <div className="cluster" style={{ gap: 8 }}>
        {query.view === 'ready' ? null : (
          <Button variant="ghost" href={invoicesHref(query, { view: 'ready' })}>
            See the {formatNumber(ready.count)}
          </Button>
        )}
        {approve}
      </div>
    </section>
  );
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = parseInvoiceQuery(params);
  const { scope, user } = await requireAppUser('/app/invoices');
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  const tz = tenant.timezone;
  const filter: supplierInvoicesRepo.InvoiceFilter = {
    supplierId: query.filter.supplierId,
    issue: query.filter.issue,
    receivedFrom: receivedFrom(query.filter.received, now, tz),
    search: query.filter.search,
  };
  const [figures, counts, suppliers, invoices, today] = await Promise.all([
    loadFigures(scope, { period: query.period, now, timeZone: tz, rules, isDemo: tenant.isDemo }),
    supplierInvoicesRepo.viewCounts(scope, filter),
    supplierInvoicesRepo.supplierOptions(scope),
    supplierInvoicesRepo.listInvoices(scope, {
      view: query.view,
      filter,
      page: query.page,
      pageSize: PAGE_SIZE,
    }),
    metrics.invoiceStats(scope, untilReal(localDay(now, tz), clock.now())),
  ]);
  const base = figures.base;
  const actingAs = user.operator ? user.name : null;
  const filtered = hasInvoiceFilters(query.filter);

  const view = (r: Row): RowView => {
    const flagged = r.status === 'flagged';
    const failed = r.failed.map((f) => ({ ...f, result: 'fail' }));
    const number = r.invoiceNumber ?? 'No number';
    const declined = r.declined ? { note: r.declined.note, at: receivedText(r.declined.at, now, tz) } : null;
    const issue = flagged ? issueOf(failed, base) : STATUS_LINE[r.status];
    return {
      id: r.id,
      href: `/app/invoices/${r.id}`,
      supplier: r.supplierName ? displayOrganizationName(r.supplierName) : 'Unknown supplier',
      ref: [number, r.shipmentRef].filter(Boolean).join(' · '),
      number,
      issue: { text: issue.text, tone: issue.tone },
      note: flagged
        ? issueNote(failed, r.currency, base, declined)
        : r.status === 'posted'
          ? r.postingRef
          : r.status === 'rejected'
            ? r.rejectedReason
            : null,
      received: r.receivedAt ? receivedText(r.receivedAt, now, tz) : '—',
      receivedShort: r.receivedAt ? receivedShort(r.receivedAt, now, tz) : 'not received',
      amount: r.totalMinor === null ? '—' : formatMoney(r.totalMinor, r.currency, { decimals: 'always' }),
      waiting: flagged && !r.approvalId ? waitingFor(r.supplierKind) : null,
      decide: flagged && r.approvalId !== null,
    };
  };

  const views: Array<{ key: View; label: string; short?: string; count?: number }> = [
    { key: 'review', label: 'Needs review', count: counts.review },
    { key: 'ready', label: 'Ready to post', short: 'Ready', count: counts.ready },
    { key: 'posted', label: 'Posted' },
    { key: 'all', label: 'All' },
  ];
  const clear = invoicesHref(query, {
    supplierId: undefined,
    issue: undefined,
    received: undefined,
    search: undefined,
  });
  const empty = (v: View) => (
    <EmptyState
      icon={<ReceiptText size={18} strokeWidth={1.8} aria-hidden />}
      title={
        filtered
          ? 'No invoice matches these filters'
          : v === 'review'
            ? 'Nothing needs review'
            : v === 'ready'
              ? 'Nothing waits to be posted'
              : 'No invoices here yet'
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
        ? 'Search looks in supplier names, invoice numbers and shipment references.'
        : v === 'review'
          ? 'Every invoice checked so far passed.'
          : 'The Accounts Payable Officer reads every supplier invoice that arrives in the accounts mailbox.'}
    </EmptyState>
  );
  const notice = noticeFor(params, null);

  const rows = invoices.rows.map(view);
  const desktop = (
    <>
      <header className="list-head">
        <div className="list-title">
          <h1 className="h1 sm">Supplier invoices</h1>
          <span className="meta">Every line checked by Accounts Payable Officer before you pay</span>
        </div>
        <UploadInvoiceButton actingAs={actingAs} />
      </header>
      {notice ? <div className="list-note-top">{notice}</div> : null}
      <nav className="tabs list-tabs" aria-label="Views">
        {views.map((v) => {
          const on = v.key === query.view;
          return (
            <a
              key={v.key}
              href={invoicesHref(query, { view: v.key })}
              className={on ? 'on' : undefined}
              aria-current={on ? 'page' : undefined}
            >
              {v.label}
              {v.count !== undefined ? (
                <>
                  {' '}
                  <span>{formatNumber(v.count)}</span>
                </>
              ) : null}
            </a>
          );
        })}
      </nav>
      <div className="list-cols">
        <div className="list-main">
          <Batch f={figures} query={query} actingAs={actingAs} />
          <div className="list-bar">
            <form action="/app/invoices" role="search" className="list-search narrow">
              <label className="field">
                <Search size={14} strokeWidth={1.8} aria-hidden="true" />
                <span className="sr-only">Search invoices</span>
                <input
                  type="search"
                  name="q"
                  defaultValue={query.filter.search ?? ''}
                  placeholder="Supplier, invoice number, shipment"
                />
              </label>
              {query.view !== 'review' ? <input type="hidden" name="view" value={query.view} /> : null}
              {query.filter.supplierId ? (
                <input type="hidden" name="supplier" value={query.filter.supplierId} />
              ) : null}
              {query.filter.issue ? <input type="hidden" name="issue" value={query.filter.issue} /> : null}
              {query.filter.received ? (
                <input type="hidden" name="received" value={query.filter.received} />
              ) : null}
              {query.period !== 'month' ? <input type="hidden" name="period" value={query.period} /> : null}
            </form>
            <FilterMenu
              label="Supplier"
              options={[
                {
                  label: 'Any supplier',
                  href: invoicesHref(query, { supplierId: undefined }),
                  active: false,
                },
                ...suppliers.map((s) => ({
                  label: displayOrganizationName(s.name),
                  href: invoicesHref(query, { supplierId: s.id }),
                  active: query.filter.supplierId === s.id,
                })),
              ]}
            />
            <FilterMenu
              label="Issue"
              options={[
                { label: 'Any issue', href: invoicesHref(query, { issue: undefined }), active: false },
                ...ISSUES.map((i) => ({
                  label: i.label,
                  href: invoicesHref(query, { issue: i.value }),
                  active: query.filter.issue === i.value,
                })),
              ]}
            />
            <FilterMenu
              label="Received"
              options={[
                { label: 'Any time', href: invoicesHref(query, { received: undefined }), active: false },
                ...(['today', 'week', 'month'] as const).map((r) => ({
                  label: RECEIVED_LABEL[r],
                  href: invoicesHref(query, { received: r }),
                  active: query.filter.received === r,
                })),
              ]}
            />
          </div>
          <section aria-label="Invoice list" className="list-table two-line">
            <DataTable
              caption="Supplier invoices"
              density="roomy"
              rows={rows}
              rowKey={(r) => r.id}
              rowHref={(r) => r.href}
              empty={empty(query.view)}
              columns={[
                {
                  key: 'supplier',
                  header: 'Supplier',
                  render: (r) => (
                    <span className="who">
                      <b>{r.supplier}</b>
                      <span className="num">{r.ref}</span>
                    </span>
                  ),
                },
                {
                  key: 'issue',
                  header: query.view === 'review' ? 'Issue' : 'Status',
                  render: (r) => (
                    <span className="who">
                      <StatusDot tone={r.issue.tone}>{r.issue.text}</StatusDot>
                      {r.note ? <span className="num">{r.note}</span> : null}
                    </span>
                  ),
                },
                {
                  key: 'received',
                  header: 'Received',
                  render: (r) => <span className="num">{r.received}</span>,
                },
                {
                  key: 'amount',
                  header: 'Amount',
                  align: 'right',
                  strong: true,
                  render: (r) => <span className="num">{r.amount}</span>,
                },
                {
                  key: 'act',
                  header: <span className="sr-only">Next step</span>,
                  align: 'right',
                  render: (r) =>
                    r.decide ? (
                      <Button size="sm" href={r.href} className="row-act">
                        Review<span className="sr-only"> {r.number}</span>
                      </Button>
                    ) : r.waiting ? (
                      <StatusDot tone="muted" className="plain">
                        {r.waiting}
                      </StatusDot>
                    ) : null,
                },
              ]}
            />
          </section>
          <footer className="list-foot">
            <span className="meta num">{rangeText(invoices)}</span>
            <div className="cluster" style={{ gap: 6 }}>
              <Button
                size="sm"
                href={invoices.page > 1 ? invoicesHref(query, { page: invoices.page - 1 }) : undefined}
                disabled={invoices.page <= 1}
                disabledReason="This is the first page"
              >
                Previous
              </Button>
              <Button
                size="sm"
                href={
                  invoices.page < invoices.pageCount
                    ? invoicesHref(query, { page: invoices.page + 1 })
                    : undefined
                }
                disabled={invoices.page >= invoices.pageCount}
                disabledReason="This is the last page"
              >
                Next
              </Button>
            </div>
          </footer>
        </div>
        <div className="list-aside">
          <Figures f={figures} query={query} />
        </div>
      </div>
    </>
  );

  // The phone shows three views; "All invoices" below them opens the fourth.
  const phoneTitle = query.view === 'all' ? 'All invoices' : views.find((v) => v.key === query.view)!.label;
  const mobileBody = (
    <>
      <h1 className="sr-only">Supplier invoices</h1>
      {notice}
      <nav className="seg full nowrap" aria-label="Invoice views">
        {views
          .filter((v) => v.key !== 'all')
          .map((v) => {
            const on = v.key === query.view;
            return (
              <a
                key={v.key}
                href={invoicesHref(query, { view: v.key })}
                className={on ? 'on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                {v.short ?? v.label}
                {v.count !== undefined ? (
                  <>
                    {' '}
                    <span className="num">{formatNumber(v.count)}</span>
                  </>
                ) : null}
              </a>
            );
          })}
      </nav>
      <Batch f={figures} query={query} actingAs={actingAs} phone />
      <Section
        title={phoneTitle}
        action={
          query.view === 'review' && today.moneyFlaggedMinor > 0 ? (
            <span className="meta num">{formatMoney(today.moneyFlaggedMinor, base)} flagged today</span>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <div className="group">{empty(query.view)}</div>
        ) : (
          <div className="group" role="region" aria-label="Invoice list">
            {rows.map((r) => (
              <a key={r.id} href={r.href} className="item top">
                <span className="row-main">
                  <span className="item-title">{r.supplier}</span>
                  <span className="meta num">
                    {r.number} · {r.receivedShort}
                  </span>
                  <StatusDot tone={r.issue.tone} className="tinted">
                    {r.issue.text}
                  </StatusDot>
                </span>
                <span className="num item-amt">{r.amount}</span>
              </a>
            ))}
          </div>
        )}
      </Section>
      {invoices.page < invoices.pageCount ? (
        <Button href={invoicesHref(query, { page: invoices.page + 1 })} block>
          Show more
        </Button>
      ) : null}
      {query.view === 'all' ? null : (
        <Button href={invoicesHref(query, { view: 'all' })} block>
          All invoices
        </Button>
      )}
    </>
  );

  return (
    <AppScreen
      active="invoices"
      mainClassName="flush"
      desktop={desktop}
      mobile={{ title: 'Supplier invoices', body: mobileBody }}
    />
  );
}
