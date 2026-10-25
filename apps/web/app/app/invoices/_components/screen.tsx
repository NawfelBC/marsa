import 'server-only';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { toBase } from '@marsa/core/invoices';
import { clockTime, localDay, monthName, periodSoFar, quarterSoFar, shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { metrics, supplierInvoicesRepo, type TenantDb } from '@marsa/db';
import { accountingLabel } from '@marsa/integrations';
import {
  Button,
  Card,
  Chip,
  Copy,
  DataTable,
  DollarSign,
  EmptyState,
  IconTile,
  ListRow,
  MobileListItem,
  MobileSection,
  Progress,
  Receipt,
  Segmented,
  Stack,
  TrendingUp,
  TriangleAlert,
  Check,
  type Column,
} from '@marsa/ui';
import type { ReactNode } from 'react';
import {
  checkTiles,
  correctedTotal,
  issueOf,
  lineRows,
  totalsOf,
  unbilledHint,
  type CheckRow,
  type LineRow,
  type Tile,
} from '../_lib/view';
import { AskSupplierButton, PostAllButton, PostCorrectedButton, UploadInvoiceButton } from '../forms';

// Supplier invoices (02 §2.8, Invoices mockup): the period's figures, what needs review, the day's
// clean invoices, and one invoice in detail with its checks, its lines against the quote and the
// unbilled-cost hint. Every figure comes from the database; every amount from code.

export type InvoicePeriod = 'today' | 'month' | 'quarter';

export function parsePeriod(value: string | undefined): InvoicePeriod {
  return value === 'today' || value === 'quarter' ? value : 'month';
}

interface Tenant {
  name: string;
  timezone: string;
  currency: string;
  isDemo: boolean;
  package: string;
}

export interface InvoicesData {
  period: InvoicePeriod;
  periodLabel: string;
  accounting: string;
  stats: metrics.InvoiceStats;
  review: supplierInvoicesRepo.ReviewItem[];
  ready: { count: number; totalMinor: number; batchApprovalId: string | null };
  base: string;
  timeZone: string;
}

export async function loadInvoices(
  scope: TenantDb,
  input: { tenant: Tenant; rules: Rules; now: Date; period: InvoicePeriod },
): Promise<InvoicesData> {
  const { tenant, rules, now } = input;
  const tz = tenant.timezone;
  const window =
    input.period === 'today'
      ? localDay(now, tz)
      : input.period === 'quarter'
        ? quarterSoFar(now, tz)
        : periodSoFar('month', now, tz, rules.general.workdayStart);
  const [stats, review, readyRows, batch, accounting] = await Promise.all([
    metrics.invoiceStats(scope, window),
    supplierInvoicesRepo.needsReview(scope),
    supplierInvoicesRepo.readyToPost(scope),
    supplierInvoicesRepo.pendingBatch(scope),
    accountingLabel(scope, tenant.isDemo),
  ]);
  const fx = rules.invoices.fx;
  const ready = batch
    ? { count: batch.count, totalMinor: batch.totalMinor, batchApprovalId: batch.id }
    : {
        count: readyRows.length,
        totalMinor: readyRows.reduce((s, i) => s + toBase(Number(i.totalMinor ?? 0), i.currency, fx), 0),
        batchApprovalId: null,
      };
  return {
    period: input.period,
    periodLabel: monthName(now, tz),
    accounting,
    stats,
    review,
    ready,
    base: fx.base,
    timeZone: tz,
  };
}

export interface InvoiceDetail {
  id: string;
  supplier: string;
  number: string;
  status: string;
  currency: string;
  totalMinor: number | null;
  received: string;
  shipmentRef: string | null;
  customerName: string | null;
  quoteNumber: string | null;
  due: string | null;
  issue: ReturnType<typeof issueOf>;
  tiles: Tile[];
  lines: LineRow[];
  compared: boolean;
  totals: ReturnType<typeof totalsOf>;
  corrected: { from: string; to: string } | null;
  hint: ReturnType<typeof unbilledHint>;
  approval: { id: string; batch: boolean } | null;
  postingRef: string | null;
  rejectedReason: string | null;
  vatRate: number;
}

export async function loadDetail(
  scope: TenantDb,
  input: { id: string; rules: Rules; now: Date; timeZone: string; base: string },
): Promise<InvoiceDetail | null> {
  const invoice = await supplierInvoicesRepo.getInvoice(scope, input.id);
  if (!invoice) return null;
  const [rows, context, source, approval] = await Promise.all([
    supplierInvoicesRepo.checksOf(scope, invoice.id),
    supplierInvoicesRepo.detailContext(scope, invoice.id),
    supplierInvoicesRepo.sourceOf(scope, invoice.id),
    supplierInvoicesRepo.pendingPostingApproval(scope, invoice.id),
  ]);
  const tz = input.timeZone;
  const checks: CheckRow[] = rows.map((r) => ({
    kind: r.kind,
    result: r.result,
    message: r.message,
    details: r.details,
  }));
  const lines = invoice.lines.map((l) => ({
    description: l.description,
    qty: l.qty,
    unitPriceMinor: l.unitPriceMinor,
    amountMinor: l.amountMinor,
    chargeCode: l.chargeCode ?? null,
  }));
  const totalMinor = invoice.totalMinor === null ? null : Number(invoice.totalMinor);
  const currency = invoice.currency;
  const receivedAt = invoice.receivedAt ?? invoice.createdAt;
  const sameDay = localDateString(receivedAt, tz) === localDateString(input.now, tz);
  // Invoices arrive by email unless someone uploaded the file (or it came over WhatsApp).
  const channel =
    source?.fileSource === 'upload'
      ? 'uploaded'
      : source?.fileSource === 'whatsapp'
        ? 'by WhatsApp'
        : 'by email';
  const corrected = correctedTotal(checks, totalMinor);
  const money = (minor: number) => formatMoney(minor, currency, { decimals: 'always' });
  const failed = checks.filter((c) => c.result === 'fail');
  return {
    id: invoice.id,
    supplier: context?.supplierName ? displayOrganizationName(context.supplierName) : 'Unknown supplier',
    number: invoice.invoiceNumber ?? 'No number',
    status: invoice.status,
    currency,
    totalMinor,
    received: `Received ${sameDay ? clockTime(receivedAt, tz) : shortDate(receivedAt, tz)} ${channel}`,
    shipmentRef: context?.shipmentRef ?? null,
    customerName: context?.customerName ? displayOrganizationName(context.customerName) : null,
    quoteNumber: context?.quoteNumber ?? null,
    due: invoice.dueDate ? shortDate(new Date(`${invoice.dueDate}T12:00:00Z`), tz) : null,
    issue: issueOf(failed, input.base),
    tiles: checkTiles(checks, input.base, input.rules.invoices.vatRatePercent),
    lines: lineRows(lines, checks, currency, input.base),
    compared: checks.some((c) => c.kind === 'invoice_vs_expected_cost'),
    totals: totalsOf(
      lines,
      checks,
      currency,
      invoice.vatMinor === null ? null : Number(invoice.vatMinor),
      totalMinor,
    ),
    corrected:
      corrected !== null && totalMinor !== null ? { from: money(totalMinor), to: money(corrected) } : null,
    hint: unbilledHint(
      lines,
      checks,
      currency,
      context?.customerName ? displayOrganizationName(context.customerName) : null,
    ),
    approval: approval ? { id: approval.id, batch: approval.batch } : null,
    postingRef: invoice.postingRef,
    rejectedReason: invoice.rejectedReason,
    vatRate: input.rules.invoices.vatRatePercent,
  };
}

const CATEGORY_WORDS: Array<[keyof metrics.InvoiceStats['flaggedByCategory'], string, string]> = [
  ['totals', 'total', 'totals'],
  ['vat', 'VAT', 'VAT'],
  ['duplicate', 'duplicate', 'duplicates'],
  ['above_quote', 'above quote', 'above quote'],
];

/** "9 totals · 6 VAT · 5 duplicates · 3 above quote" (categories with none are left out). */
export function breakdown(by: metrics.InvoiceStats['flaggedByCategory']): string {
  return CATEGORY_WORDS.filter(([k]) => by[k] > 0)
    .map(([k, one, many]) => `${by[k]} ${by[k] === 1 ? one : many}`)
    .join(' · ');
}

const ICONS = { totals: Receipt, vat: TriangleAlert, duplicate: Copy, above_quote: TrendingUp } as const;

function IssueTile({ issue }: { issue: InvoiceDetail['issue'] | ReturnType<typeof issueOf> }) {
  const Glyph = issue.category ? ICONS[issue.category] : Receipt;
  return (
    <IconTile tone={issue.tone === 'crit' ? 'crit' : 'warn'}>
      <Glyph size={17} strokeWidth={1.8} />
    </IconTile>
  );
}

const fmtCount = (n: number) => formatNumber(n);

function periodSwitch(data: InvoicesData, base: string, fullWidth = false) {
  return (
    <Segmented
      label="Period"
      value={data.period}
      fullWidth={fullWidth}
      options={[
        { value: 'today', label: 'Today', href: `${base}?period=today` },
        { value: 'month', label: data.periodLabel, href: base },
        { value: 'quarter', label: 'Quarter', href: `${base}?period=quarter` },
      ]}
    />
  );
}

function postedPercent(stats: metrics.InvoiceStats) {
  return stats.checked > 0 ? Math.min(100, Math.round((stats.posted / stats.checked) * 100)) : 0;
}

export function DesktopStats({ data }: { data: InvoicesData }) {
  const { stats } = data;
  return (
    <section
      aria-label="Figures for the period"
      style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}
    >
      <Card className="m-stat">
        <span className="m-stat-label">Invoices checked</span>
        <span className="m-stat-value">{fmtCount(stats.checked)}</span>
        <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
          from {fmtCount(stats.suppliers)} supplier{stats.suppliers === 1 ? '' : 's'}
        </span>
      </Card>
      <Card className="m-stat">
        <span className="m-stat-label">Posted to {data.accounting}</span>
        <span className="m-stat-value">{fmtCount(stats.posted)}</span>
        <Progress thin value={postedPercent(stats)} label={`Posted to ${data.accounting}`} />
      </Card>
      <Card className="m-stat">
        <span className="m-stat-label">Flagged for review</span>
        <span className="m-stat-value">{fmtCount(stats.flagged)}</span>
        <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
          {stats.flagged > 0 ? breakdown(stats.flaggedByCategory) : 'Nothing flagged'}
        </span>
      </Card>
      <Card className="m-stat" glow>
        <span className="m-stat-label" style={{ color: 'var(--text-2)' }}>
          Money flagged
        </span>
        <span className="m-stat-value" style={{ color: 'var(--accent-text)' }}>
          {formatMoney(stats.moneyFlaggedMinor, data.base)}
        </span>
        <span style={{ fontSize: 13, color: 'var(--text-2)' }}>
          before it was paid
          {stats.vatAtRiskMinor > 0 ? ` · VAT at risk ${formatMoney(stats.vatAtRiskMinor, data.base)}` : ''}
        </span>
      </Card>
    </section>
  );
}

function ReadyRow({
  data,
  actingAs,
  mobile,
}: {
  data: InvoicesData;
  actingAs: string | null;
  mobile?: boolean;
}) {
  const { ready } = data;
  if (ready.count === 0) return null;
  const total = formatMoney(ready.totalMinor, data.base);
  const action = ready.batchApprovalId ? (
    <Button href={`/app/approvals/${ready.batchApprovalId}`} variant="secondary" size="sm">
      Post all
    </Button>
  ) : (
    <PostAllButton count={ready.count} total={total} accounting={data.accounting} actingAs={actingAs} />
  );
  const tile = (
    <IconTile tone="ok">
      <Check size={17} strokeWidth={2.4} />
    </IconTile>
  );
  const title = `${ready.count} invoice${ready.count === 1 ? '' : 's'}`;
  if (mobile) {
    return (
      <div className="mm-item" style={{ alignItems: 'center' }}>
        {tile}
        <div className="mm-item-main">
          <span className="mm-meta">All checks passed · ready to post</span>
          <span className="mm-title">{title}</span>
          <span className="mm-desc">{total} in total</span>
        </div>
        {action}
      </div>
    );
  }
  return (
    <ListRow
      tile={tile}
      meta="All checks passed · ready to post"
      title={title}
      desc={`${total} in total`}
      actions={action}
      style={{ alignItems: 'flex-start' }}
    />
  );
}

const amountOf = (i: supplierInvoicesRepo.ReviewItem) =>
  i.totalMinor === null ? null : formatMoney(i.totalMinor, i.currency, { decimals: 'always' });

export function ReviewList({
  data,
  selectedId,
  actingAs,
}: {
  data: InvoicesData;
  selectedId: string | null;
  actingAs: string | null;
}) {
  return (
    <Card
      as="section"
      aria-label="Needs review"
      padded={false}
      style={{
        flex: '1 1 340px',
        maxWidth: 420,
        minWidth: 0,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div className="m-head" style={{ padding: '8px 8px 6px' }}>
        <h2 className="m-h2">Needs review</h2>
        <Chip tone={data.review.length > 0 ? 'warn' : 'ok'}>{data.review.length}</Chip>
      </div>
      {data.review.length === 0 ? (
        <EmptyState>Nothing needs review. Every invoice checked so far passed.</EmptyState>
      ) : (
        data.review.map((item) => {
          const issue = issueOf(
            item.failed.map((f) => ({ ...f, result: 'fail' })),
            data.base,
          );
          const selected = item.id === selectedId;
          return (
            <ListRow
              key={item.id}
              href={`/app/invoices/${item.id}`}
              selected={selected}
              style={{ alignItems: 'flex-start' }}
              tile={<IssueTile issue={issue} />}
              meta={<span style={selected ? { color: 'var(--accent-text)' } : undefined}>{issue.text}</span>}
              title={item.supplierName ? displayOrganizationName(item.supplierName) : 'Unknown supplier'}
              desc={
                <>
                  <span className="m-mono">{item.invoiceNumber ?? 'No number'}</span>
                  {amountOf(item) ? ` · ${amountOf(item)}` : ''}
                </>
              }
            />
          );
        })
      )}
      <ReadyRow data={data} actingAs={actingAs} />
    </Card>
  );
}

function TileGrid({ tiles, compact }: { tiles: Tile[]; compact?: boolean }) {
  return (
    <div
      className={compact ? 'mm-grid2' : undefined}
      style={
        compact
          ? undefined
          : { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }
      }
    >
      {tiles.map((t) => (
        <div
          key={t.label}
          className={`m-field iv-tile${t.tone === 'warn' ? ' is-flag' : ''}`}
          style={compact ? { padding: '10px 12px' } : undefined}
        >
          <span className="m-field-label">
            {compact && t.label === 'Supplier tax number' ? 'Tax number' : t.label}
          </span>
          <span
            className={`m-field-value${t.tone === 'ok' ? ' is-ok' : t.tone === 'muted' ? ' is-muted' : ''}`}
            style={compact ? { fontSize: 13.5 } : undefined}
          >
            {compact && t.value === 'Present, valid format' ? 'Valid format' : t.value}
          </span>
        </div>
      ))}
    </div>
  );
}

type TableRow = {
  key: string;
  line: LineRow | null;
  label: string;
  amount: string;
  className?: string;
  chip?: ReactNode;
};

function LinesTable({ detail }: { detail: InvoiceDetail }) {
  const rows: TableRow[] = [
    ...detail.lines.map((l, i) => ({ key: `l${i}`, line: l, label: l.description, amount: l.amount })),
    { key: 'sub', line: null, label: 'Lines subtotal', amount: detail.totals.subtotal, className: 'iv-sum' },
    {
      key: 'vat',
      line: null,
      label: `VAT ${detail.vatRate}%`,
      amount: detail.totals.vat,
      className: 'iv-sum',
    },
    {
      key: 'correct',
      line: null,
      label: 'Correct total',
      amount: detail.totals.correct,
      className: 'iv-strong',
    },
    ...(detail.totals.printed
      ? [
          {
            key: 'printed',
            line: null,
            label: 'Total printed on invoice',
            amount: detail.totals.printed,
            ...(detail.totals.gap
              ? {
                  className: 'iv-printed',
                  chip: (
                    <Chip tone="warn" dot>
                      {detail.totals.gap}
                    </Chip>
                  ),
                }
              : {}),
          },
        ]
      : []),
  ];
  const columns: Column<TableRow>[] = [
    { key: 'line', header: 'Line', render: (r) => r.label },
    { key: 'qty', header: 'Qty', align: 'right', render: (r) => r.line?.qty ?? '' },
    { key: 'rate', header: 'Rate', align: 'right', render: (r) => r.line?.rate ?? '' },
    {
      key: 'amount',
      header: `Amount (${detail.currency})`,
      align: 'right',
      render: (r) => r.amount,
    },
    ...(detail.compared || detail.totals.gap
      ? [
          {
            key: 'verdict',
            header: detail.compared ? 'Against the quote' : '',
            render: (r: TableRow) =>
              r.chip ??
              (r.line?.verdict ? (
                <Chip tone={r.line.verdict.tone} dot>
                  {r.line.verdict.text}
                </Chip>
              ) : null),
          },
        ]
      : []),
  ];
  return (
    <DataTable
      caption={`Lines of ${detail.number}`}
      rows={rows}
      rowKey={(r) => r.key}
      columns={columns}
      rowClassName={(r) => r.className}
    />
  );
}

function detailSource(detail: InvoiceDetail) {
  return detail.quoteNumber
    ? `Read from PDF · compared with quote ${detail.quoteNumber}${detail.shipmentRef ? ' for this shipment' : ''}`
    : detail.compared
      ? 'Read from PDF · compared with the quoted cost'
      : 'Read from PDF · no quote to compare with';
}

/** The decision buttons, or where the invoice stands when nothing is left to decide here. */
function decision(detail: InvoiceDetail, actingAs: string | null, mobile: boolean) {
  const size = 'lg' as const;
  if (detail.status === 'flagged' && detail.approval && !detail.approval.batch) {
    return (
      <>
        <AskSupplierButton
          invoiceId={detail.id}
          supplier={detail.supplier}
          actingAs={actingAs}
          size={size}
          block={mobile}
        />
        {detail.corrected ? (
          <PostCorrectedButton
            invoiceId={detail.id}
            from={detail.corrected.from}
            to={detail.corrected.to}
            actingAs={actingAs}
            size={size}
            {...(mobile ? { style: { width: '100%' } } : {})}
          />
        ) : (
          <Button href={`/app/approvals/${detail.approval.id}`} variant="primary" size={size} block={mobile}>
            Review and post
          </Button>
        )}
      </>
    );
  }
  const state =
    detail.status === 'flagged'
      ? { tone: 'warn' as const, text: "Waiting for the supplier's answer" }
      : detail.status === 'posted'
        ? { tone: 'ok' as const, text: `Posted${detail.postingRef ? ` · ${detail.postingRef}` : ''}` }
        : detail.status === 'pending_approval' || detail.approval?.batch
          ? { tone: 'info' as const, text: "In today's batch to post" }
          : detail.status === 'ready_to_post'
            ? { tone: 'ok' as const, text: 'All checks passed · ready to post' }
            : detail.status === 'duplicate'
              ? { tone: 'muted' as const, text: 'Closed as a duplicate' }
              : detail.status === 'rejected'
                ? { tone: 'muted' as const, text: detail.rejectedReason ?? 'Not for payment' }
                : { tone: 'muted' as const, text: 'Being checked' };
  return (
    <Chip tone={state.tone} dot>
      {state.text}
    </Chip>
  );
}

function context(detail: InvoiceDetail, withReceived: boolean) {
  return (
    <>
      {withReceived ? detail.received : <span className="m-mono">{detail.number}</span>}
      {detail.shipmentRef ? (
        <>
          {' · shipment '}
          <a className="m-mono" href={`/app/shipments/${detail.shipmentRef}`} style={{ color: 'inherit' }}>
            {detail.shipmentRef}
          </a>
        </>
      ) : null}
      {detail.due ? ` · due ${detail.due}` : ''}
    </>
  );
}

function hintBody(detail: InvoiceDetail, fullPackage: boolean) {
  const hint = detail.hint;
  if (!hint) return null;
  // D31: the action belongs to the Full-package Cost Controller; below it the hint is view-only.
  if (fullPackage)
    return `${hint.fact}${hint.customerName ? ` Add it to ${hint.customerName}'s invoice?` : ''}`;
  return `${hint.fact}${hint.customerName ? ` It is not on ${hint.customerName}'s invoice yet.` : ''} Your Cost Controller would bill this.`;
}

export function DesktopDetail({
  detail,
  actingAs,
  fullPackage,
}: {
  detail: InvoiceDetail;
  actingAs: string | null;
  fullPackage: boolean;
}) {
  return (
    <section
      aria-label={`Invoice ${detail.number}`}
      style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <Card
        glow
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 14,
          justifyContent: 'space-between',
          alignItems: 'flex-start',
        }}
      >
        <Stack gap={6}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-2)' }}>
            Accounts Payable Officer · assists your accounts team
          </span>
          <h2 style={{ margin: 0, fontSize: 26, fontWeight: 650, letterSpacing: '-0.02em' }}>
            {detail.supplier} · {detail.number}
          </h2>
          <span style={{ fontSize: 13.5, color: 'var(--text-2)' }}>{context(detail, true)}</span>
        </Stack>
        <div className="m-cluster" style={{ gap: 8 }}>
          {decision(detail, actingAs, false)}
        </div>
      </Card>
      <TileGrid tiles={detail.tiles} />
      <Card style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="m-head">
          <h3 className="m-h3">Invoice lines</h3>
          <span style={{ fontSize: 12, color: 'var(--faint)' }}>{detailSource(detail)}</span>
        </div>
        <LinesTable detail={detail} />
      </Card>
      {detail.hint ? (
        <Card
          as="section"
          aria-label="Unbilled cost"
          style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <IconTile tone="accent" size="lg">
            <DollarSign size={22} strokeWidth={1.8} />
          </IconTile>
          <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span className="m-h3">{detail.hint.title}</span>
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>{hintBody(detail, fullPackage)}</span>
          </div>
        </Card>
      ) : null}
    </section>
  );
}

export function MobileDetailCard({
  detail,
  actingAs,
  fullPackage,
  standalone = false,
}: {
  detail: InvoiceDetail;
  actingAs: string | null;
  fullPackage: boolean;
  /** Its own screen (the supplier is the page's heading) rather than a card on the overview. */
  standalone?: boolean;
}) {
  const Heading = standalone ? 'h1' : 'h2';
  return (
    <section className="mm-section" aria-label={`Invoice ${detail.number}`}>
      <div className="mm-card iv-hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <IssueTile issue={detail.issue} />
          <div className="mm-item-main">
            {detail.issue.category ? (
              <span className="mm-meta mm-meta--accent">{detail.issue.text}</span>
            ) : null}
            <Heading className="mm-title" style={{ fontSize: 16, margin: 0 }}>
              {detail.supplier}
            </Heading>
            <span className="mm-desc">{context(detail, false)}</span>
          </div>
        </div>
        <TileGrid tiles={detail.tiles} compact />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="mm-label">
            Invoice lines{detail.quoteNumber ? ` · vs quote ${detail.quoteNumber}` : ''}
          </span>
          <div className="m-inset" style={{ padding: '4px 14px' }}>
            {detail.lines.map((l, i) => (
              <div key={i} className="mm-kv" style={i === 0 ? { paddingTop: 11 } : undefined}>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ color: 'var(--text)', fontWeight: 600 }}>{l.description}</span>
                  <span className={`iv-line-note${l.verdict?.tone === 'info' ? ' is-info' : ''}`}>
                    {[l.qty && l.rate ? `${l.qty} × ${l.rate}` : null, l.verdict?.text.toLowerCase()]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <b>{l.amount}</b>
              </div>
            ))}
            <div className="mm-kv">
              <span>Lines subtotal</span>
              <b>{detail.totals.subtotal}</b>
            </div>
            <div className="mm-kv">
              <span>VAT {detail.vatRate}%</span>
              <b>{detail.totals.vat}</b>
            </div>
            <div className="mm-kv">
              <span style={{ color: 'var(--text)', fontWeight: 700 }}>Correct total</span>
              <b style={{ fontWeight: 800 }}>{detail.totals.correct}</b>
            </div>
            {detail.totals.printed ? (
              <div className="mm-kv" style={{ paddingBottom: 11 }}>
                <span style={{ color: detail.totals.gap ? 'var(--warn)' : 'var(--text)', fontWeight: 700 }}>
                  Total printed on invoice
                </span>
                <b style={{ color: detail.totals.gap ? 'var(--warn)' : undefined, fontWeight: 800 }}>
                  {detail.totals.printed}
                </b>
              </div>
            ) : null}
          </div>
          {detail.totals.gap ? (
            <Chip tone="warn" dot style={{ alignSelf: 'flex-start' }}>
              {detail.totals.gap}
            </Chip>
          ) : null}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column-reverse', gap: 8, alignItems: 'stretch' }}>
          {decision(detail, actingAs, true)}
        </div>
      </div>
      {detail.hint ? (
        <div className="mm-item" style={{ alignItems: 'flex-start' }}>
          <IconTile tone="accent">
            <DollarSign size={17} strokeWidth={1.8} />
          </IconTile>
          <div className="mm-item-main">
            <span className="mm-title">{detail.hint.title}</span>
            <span className="mm-desc">{hintBody(detail, fullPackage)}</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function MobileOverview({
  data,
  detail,
  actingAs,
  fullPackage,
}: {
  data: InvoicesData;
  detail: InvoiceDetail | null;
  actingAs: string | null;
  fullPackage: boolean;
}) {
  const { stats } = data;
  const others = data.review.filter((r) => r.id !== detail?.id);
  return (
    <>
      <h1 className="m-sr">Supplier invoices</h1>
      <p className="mm-sub" style={{ marginTop: -4 }}>
        Every carrier, trucker and partner bill is read, checked and posted to {data.accounting} after
        approval.
      </p>
      {periodSwitch(data, '/app/invoices', true)}
      <section
        aria-label="Figures for the period"
        style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <div className="mm-card mm-card--glow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="mm-stat-label" style={{ color: 'var(--text-2)' }}>
            Money flagged before it was paid
          </span>
          <span
            className="m-num"
            style={{
              fontSize: 34,
              fontWeight: 650,
              letterSpacing: '-0.03em',
              color: 'var(--accent-text)',
              lineHeight: 1.15,
            }}
          >
            {formatMoney(stats.moneyFlaggedMinor, data.base)}
          </span>
          <span className="mm-stat-note">
            {stats.flagged > 0 ? breakdown(stats.flaggedByCategory) : 'Nothing flagged'}
          </span>
        </div>
        <div className="mm-grid2">
          <div className="mm-stat">
            <span className="mm-stat-label">Checked</span>
            <span className="mm-stat-value">{fmtCount(stats.checked)}</span>
            <span className="mm-stat-note">from {fmtCount(stats.suppliers)} suppliers</span>
          </div>
          <div className="mm-stat">
            <span className="mm-stat-label">
              Posted to {data.accounting === 'Zoho Books' ? 'Zoho' : 'accounts'}
            </span>
            <span className="mm-stat-value">{fmtCount(stats.posted)}</span>
            <div style={{ marginTop: 4 }}>
              <Progress thin value={postedPercent(stats)} label={`Posted to ${data.accounting}`} />
            </div>
          </div>
        </div>
      </section>
      <nav className="mm-scroll" aria-label="Invoices">
        <a className="mm-filter is-on" href="/app/invoices" aria-current="true">
          Needs review <b>{data.review.length}</b>
        </a>
        <a className="mm-filter" href="/app/invoices/all?status=ready_to_post">
          Ready to post <b>{data.ready.count}</b>
        </a>
        <a className="mm-filter" href="/app/invoices/all?status=posted">
          Posted
        </a>
        <a className="mm-filter" href="/app/invoices/all">
          All
        </a>
      </nav>
      {detail ? <MobileDetailCard detail={detail} actingAs={actingAs} fullPackage={fullPackage} /> : null}
      {others.length > 0 || data.ready.count > 0 || !detail ? (
        <MobileSection
          title={detail ? 'Also needs review' : 'Needs review'}
          aside={others.length > 0 ? <Chip tone="warn">{others.length}</Chip> : undefined}
        >
          <div className="mm-list">
            {others.map((item) => {
              const issue = issueOf(
                item.failed.map((f) => ({ ...f, result: 'fail' })),
                data.base,
              );
              return (
                <MobileListItem
                  key={item.id}
                  href={`/app/invoices/${item.id}`}
                  tile={<IssueTile issue={issue} />}
                  meta={issue.text}
                  title={item.supplierName ? displayOrganizationName(item.supplierName) : 'Unknown supplier'}
                  amount={amountOf(item)}
                  desc={<span className="m-mono">{item.invoiceNumber ?? 'No number'}</span>}
                />
              );
            })}
            {others.length === 0 && !detail ? (
              <EmptyState>Nothing needs review. Every invoice checked so far passed.</EmptyState>
            ) : null}
            <ReadyRow data={data} actingAs={actingAs} mobile />
          </div>
        </MobileSection>
      ) : null}
    </>
  );
}

export function DesktopHead({
  data,
  actingAs,
  notice,
}: {
  data: InvoicesData;
  actingAs: string | null;
  notice: ReactNode;
}) {
  return (
    <>
      <div className="m-head" style={{ alignItems: 'flex-end' }}>
        <Stack gap={6}>
          <span className="m-eyebrow">Invoices · Accounts Payable Officer</span>
          <h1 className="m-h1">Supplier invoices</h1>
          <p className="m-sub">
            Every carrier, trucker and partner bill is read, checked and posted to {data.accounting} after
            approval.
          </p>
        </Stack>
        <div className="m-cluster" style={{ gap: 10 }}>
          <a href="/app/invoices/all" style={{ fontSize: 13, fontWeight: 700 }}>
            All invoices
          </a>
          <UploadInvoiceButton actingAs={actingAs} />
          {periodSwitch(data, '/app/invoices')}
        </div>
      </div>
      {notice}
    </>
  );
}

/** One-line confirmations after an action (?posted=14, ?asked=1, ...). */
export function noticeFor(query: Record<string, string | undefined>, supplier: string | null): ReactNode {
  const text = query.posted
    ? `Posting ${query.posted} invoice${query.posted === '1' ? '' : 's'}. Each one shows as posted when it is done.`
    : query.corrected
      ? 'Posting with the corrected total. The note is in the posting memo.'
      : query.asked
        ? `The Accounts Payable Officer is drafting the email to ${supplier ?? 'the supplier'}. It will wait in Approvals for you.`
        : query.uploaded
          ? 'Uploaded. The Accounts Payable Officer is reading it and will add it here in a moment.'
          : null;
  return text ? (
    <Chip tone="ok" role="status" style={{ alignSelf: 'flex-start' }}>
      {text}
    </Chip>
  ) : null;
}
