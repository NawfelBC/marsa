import { SUPPLIER_INVOICE_STATUSES, type SupplierInvoiceStatus } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { zonedTime } from '@marsa/core/time';
import { supplierInvoicesRepo, tenantsRepo } from '@marsa/db';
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
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';

export const metadata: Metadata = { title: 'All supplier invoices' };

// The full list (02 §2.8): every supplier invoice with filters (status, supplier, shipment, date), newest
// first. Filters live in the URL, so the list works without JavaScript and links can be shared.

const PAGE = 50;

const STATUS: Record<
  SupplierInvoiceStatus,
  { label: string; tone: 'ok' | 'warn' | 'info' | 'muted' | 'crit' }
> = {
  received: { label: 'Received', tone: 'muted' },
  checking: { label: 'Being checked', tone: 'muted' },
  flagged: { label: 'Needs review', tone: 'warn' },
  ready_to_post: { label: 'Ready to post', tone: 'ok' },
  pending_approval: { label: 'Waiting for approval', tone: 'info' },
  posted: { label: 'Posted', tone: 'ok' },
  rejected: { label: 'Not for payment', tone: 'muted' },
  duplicate: { label: 'Duplicate', tone: 'muted' },
};

type Row = Awaited<ReturnType<typeof supplierInvoicesRepo.listInvoices>>['rows'][number];

const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export default async function AllInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const query = await searchParams;
  const { scope } = await requireAppUser('/app/invoices/all');
  const tenant = await tenantsRepo.getTenant(scope);
  const tz = tenant.timezone;
  const status = SUPPLIER_INVOICE_STATUSES.includes(query.status as SupplierInvoiceStatus)
    ? (query.status as SupplierInvoiceStatus)
    : undefined;
  const q = query.q?.trim().slice(0, 80) || undefined;
  const from = day(query.from);
  const to = day(query.to);
  const page = Math.max(1, Math.min(1000, Number.parseInt(query.page ?? '1', 10) || 1));
  const { rows, total } = await supplierInvoicesRepo.listInvoices(scope, {
    status,
    q,
    from: from ? zonedTime(from, '00:00', tz) : undefined,
    // The "to" day is included: up to the start of the next day.
    to: to ? new Date(zonedTime(to, '00:00', tz).getTime() + 86_400_000) : undefined,
    limit: PAGE,
    offset: (page - 1) * PAGE,
  });
  const link = (p: number) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (p > 1) params.set('page', String(p));
    const s = params.toString();
    return `/app/invoices/all${s ? `?${s}` : ''}`;
  };
  const amount = (r: Row) =>
    r.totalMinor === null ? '—' : formatMoney(r.totalMinor, r.currency, { decimals: 'always' });
  const supplier = (r: Row) =>
    r.supplierName ? displayOrganizationName(r.supplierName) : 'Unknown supplier';
  const chip = (r: Row) => (
    <Chip tone={STATUS[r.status].tone} dot>
      {STATUS[r.status].label}
    </Chip>
  );
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: 'Invoice',
      mono: true,
      render: (r) => <a href={`/app/invoices/${r.id}`}>{r.invoiceNumber ?? 'No number'}</a>,
    },
    { key: 'supplier', header: 'Supplier', render: supplier },
    {
      key: 'shipment',
      header: 'Shipment',
      mono: true,
      render: (r) => (r.shipmentRef ? <a href={`/app/shipments/${r.shipmentRef}`}>{r.shipmentRef}</a> : '—'),
    },
    {
      key: 'received',
      header: 'Received',
      render: (r) => (r.receivedAt ? shortDate(r.receivedAt, tz) : '—'),
    },
    { key: 'amount', header: 'Amount', align: 'right', render: amount },
    { key: 'status', header: 'Status', render: chip },
  ];
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filters = (
    <form
      method="get"
      action="/app/invoices/all"
      className="m-cluster"
      style={{ gap: 10 }}
      aria-label="Filters"
    >
      <label className="m-sr" htmlFor="inv-status">
        Status
      </label>
      <Select
        id="inv-status"
        name="status"
        className="m-select--chip"
        defaultValue={status ?? ''}
        placeholder="Status: Any"
        options={SUPPLIER_INVOICE_STATUSES.map((s) => ({ value: s, label: STATUS[s].label }))}
      />
      <label className="m-sr" htmlFor="inv-q">
        Supplier, invoice or shipment
      </label>
      <Input
        id="inv-q"
        type="search"
        name="q"
        defaultValue={q ?? ''}
        placeholder="Supplier, invoice or shipment"
        style={{ minWidth: 220 }}
      />
      <label className="m-sr" htmlFor="inv-from">
        Received from
      </label>
      <Input id="inv-from" type="date" name="from" defaultValue={from ?? ''} />
      <label className="m-sr" htmlFor="inv-to">
        Received until
      </label>
      <Input id="inv-to" type="date" name="to" defaultValue={to ?? ''} />
      <Button type="submit" variant="secondary">
        Filter
      </Button>
      {status || q || from || to ? (
        <a href="/app/invoices/all" style={{ fontSize: 13, fontWeight: 700 }}>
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
  const count = `${total.toLocaleString('en-US')} invoice${total === 1 ? '' : 's'}`;
  const empty = <EmptyState>No invoice matches these filters.</EmptyState>;
  return (
    <AppScreen
      active="invoices"
      desktop={
        <>
          <div className="m-head" style={{ alignItems: 'flex-end' }}>
            <div className="m-stack" style={{ gap: 6 }}>
              <nav className="m-crumbs" aria-label="Breadcrumb">
                <a href="/app/invoices">Invoices</a>
                <span aria-hidden="true">/</span>
                <span>All invoices</span>
              </nav>
              <h1 className="m-h1">All supplier invoices</h1>
              <p className="m-sub">{count}</p>
            </div>
          </div>
          {filters}
          <Card>
            <DataTable
              caption="Supplier invoices"
              rows={rows}
              rowKey={(r) => r.id}
              columns={columns}
              empty={empty}
            />
          </Card>
          {pager}
        </>
      }
      mobile={{
        title: 'All invoices',
        subtitle: count,
        back: { href: '/app/invoices', label: 'Invoices' },
        body: (
          <>
            {filters}
            <div className="mm-list">
              {rows.length === 0
                ? empty
                : rows.map((r) => (
                    <MobileListItem
                      key={r.id}
                      href={`/app/invoices/${r.id}`}
                      meta={STATUS[r.status].label}
                      title={supplier(r)}
                      amount={amount(r)}
                      desc={
                        <span className="m-mono">
                          {r.invoiceNumber ?? 'No number'}
                          {r.shipmentRef ? ` · ${r.shipmentRef}` : ''}
                        </span>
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
