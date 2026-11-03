import { tenantsRepo } from '@marsa/db';
import {
  Badge,
  Breadcrumbs,
  Button,
  CheckLine,
  CheckList,
  DataTable,
  KeyValue,
  MenuLink,
  MoreMenu,
  StatusDot,
} from '@marsa/ui';
import { ChevronRight, FileText, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { HistorySection } from '../../_components/history';
import { AppScreen } from '../../_shell/screen';
import { loadDetail, type InvoiceDetail } from '../_lib/detail';
import { noticeFor } from '../_lib/notice';
import { STATUS_BADGE, type LineRow } from '../_lib/view';
import { AskSupplierButton, PostAnywayButton, PostCorrectedButton } from '../forms';

export const metadata: Metadata = { title: 'Supplier invoice' };

// One supplier invoice (02 §2.8, design/screens/InvoiceDetail and PhoneInvoiceDetail): what the checks
// found as the heading, the decision beside it, the lines against the quote and the totals code computed,
// the unbilled cost, the email to the supplier, and where the numbers come from.

type Detail = InvoiceDetail;

/** Waiting for this decision: the invoice's own posting approval (a batch is decided on its own page). */
const decidable = (d: Detail) => d.status === 'flagged' && d.approval !== null && !d.approval.batch;

function Lines({ d }: { d: Detail }) {
  const t = d.totals;
  return (
    <div className="panel">
      <DataTable<LineRow>
        caption={`Lines of ${d.number}`}
        rows={d.lines}
        rowKey={(l) => `${l.description}·${l.amount}`}
        columns={[
          { key: 'line', header: 'Description', strong: true, wrap: true, render: (l) => l.description },
          { key: 'qty', header: 'Qty', align: 'right', render: (l) => <span className="num">{l.qty}</span> },
          {
            key: 'rate',
            header: 'Unit price',
            align: 'right',
            render: (l) => <span className="num">{l.rate}</span>,
          },
          {
            key: 'amount',
            header: d.currency,
            align: 'right',
            render: (l) => <span className="num">{l.amount}</span>,
          },
          ...(d.compared
            ? [
                {
                  key: 'verdict',
                  header: 'Against the quote',
                  render: (l: LineRow) =>
                    l.verdict ? <StatusDot tone={l.verdict.tone}>{l.verdict.text}</StatusDot> : null,
                },
              ]
            : []),
        ]}
      />
      <dl className="tot num" aria-label="Totals">
        <dt>Lines subtotal</dt>
        <dd>{t.subtotal}</dd>
        <dt>VAT {d.vatRate}%</dt>
        <dd>{t.vat}</dd>
        <dt className="sum">Correct total</dt>
        <dd className="sum">{t.correct}</dd>
        {t.printed ? (
          <>
            <dt>Printed on the invoice</dt>
            <dd className={t.gap ? 'c-warn strong' : undefined}>{t.printed}</dd>
          </>
        ) : null}
        {t.gap && d.difference ? (
          <>
            <dt className="c-warn strong">Difference</dt>
            <dd className="c-warn strong">
              {d.difference}
              <span className="sr-only"> ({t.gap})</span>
            </dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

/** D31: billing the cost is the Full-package Cost Controller's; below it the hint only informs. */
function hintBody(d: Detail, fullPackage: boolean) {
  const h = d.hint!;
  if (fullPackage) return `${h.fact}${h.customerName ? ` Add it to ${h.customerName}'s invoice?` : ''}`;
  return `${h.fact}${h.customerName ? ` It is not on ${h.customerName}'s invoice yet.` : ''} Your Cost Controller would bill this.`;
}

/** The phone's one line under the question. */
function hintLine(d: Detail, fullPackage: boolean) {
  const customer = d.hint?.customerName;
  if (fullPackage) return customer ? `Add it to ${customer}'s invoice` : 'Add it to the customer invoice';
  return `${customer ? `Not on ${customer}'s invoice yet. ` : ''}Your Cost Controller would bill this.`;
}

function Hint({ d, fullPackage }: { d: Detail; fullPackage: boolean }) {
  if (!d.hint) return null;
  return (
    <section className="iv-hint" aria-label="Unbilled cost">
      <div className="iv-hint-text">
        <span className="iv-hint-title">{d.hint.title}</span>
        <span className="iv-hint-body">{hintBody(d, fullPackage)}</span>
      </div>
      {fullPackage && d.billingApprovalId ? (
        <Button size="sm" href={`/app/approvals/${d.billingApprovalId}`}>
          Add to customer invoice
        </Button>
      ) : null}
    </section>
  );
}

function queryState(d: Detail): { text: string; tone: 'accent' | 'ok' | 'muted' } | null {
  const q = d.query;
  if (!q) return null;
  if (q.status === 'pending') return { text: 'Waiting for your approval', tone: 'accent' };
  if (q.status === 'approved' || q.status === 'executed') return { text: 'Sent', tone: 'ok' };
  if (q.status === 'rejected') return { text: 'Not sent', tone: 'muted' };
  return { text: 'Sending', tone: 'muted' };
}

function Draft({ d }: { d: Detail }) {
  const q = d.query;
  const state = queryState(d);
  if (!q || !state) return null;
  return (
    <section className="sec" aria-label="Email to the supplier">
      <div className="sec-head">
        <h2 className="h2">{q.status === 'pending' ? 'Draft to the supplier' : 'Email to the supplier'}</h2>
        <StatusDot tone={state.tone}>{state.text}</StatusDot>
      </div>
      <div className="panel">
        <div className="ap-to">
          To <span className="ap-to-name">{q.to.join(', ') || d.supplier}</span>
          {q.attached ? ' · invoice PDF attached' : ''}
        </div>
        <div className="ap-body">
          {q.subject ? <span className="ap-to-name">{q.subject}</span> : null}
          <p className="ap-text">{q.body}</p>
          {q.status === 'pending' ? (
            <div>
              <Button size="sm" href={`/app/approvals/${q.id}`}>
                Review the email
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** The text with the first mention of the linked invoice number opening that invoice. */
function Linked({ text, link }: { text: string; link: Detail['duplicateOf'] }) {
  const at = link ? text.indexOf(link.label) : -1;
  if (!link || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <a href={link.href} className="lnk num" style={{ fontSize: 'inherit' }}>
        {link.label}
      </a>
      {text.slice(at + link.label.length)}
    </>
  );
}

function Checks({ d, phone = false }: { d: Detail; phone?: boolean }) {
  // On a phone what failed is the heading; the list keeps the rest.
  const shown = phone && d.headline ? d.checks.filter((c) => c.status !== 'fail') : d.checks;
  if (shown.length === 0) return null;
  return (
    <CheckList label="Checks">
      {shown.map((c) => (
        <CheckLine
          key={`${c.status}·${c.text}`}
          status={c.status}
          {...(c.status === 'pass'
            ? {}
            : { icon: <TriangleAlert size={15} strokeWidth={1.8} aria-hidden="true" /> })}
        >
          {c.lead ? <strong className="chk-lead">{c.lead}</strong> : null}
          {c.lead ? ' ' : null}
          <Linked text={c.text} link={d.duplicateOf} />
        </CheckLine>
      ))}
    </CheckList>
  );
}

function Source({ d }: { d: Detail }) {
  if (!d.source && !d.fileId) return null;
  return (
    <div className="panel evidence-box">
      {d.source ? (
        <>
          <span className="meta">{d.source.label}</span>
          <p className="mono iv-src">
            {d.source.lines.map((l, i) => (
              <span key={i}>{l.marked ? <mark>{l.text}</mark> : l.text}</span>
            ))}
          </p>
        </>
      ) : null}
      {d.fileId ? (
        <a href={`/api/files/${d.fileId}`} className="iv-file">
          <FileText size={14} strokeWidth={1.8} aria-hidden />
          Open the invoice
        </a>
      ) : null}
    </div>
  );
}

function facts(d: Detail) {
  return [
    { label: 'Supplier', value: d.supplier },
    ...(d.shipmentRef
      ? [
          {
            label: 'Shipment',
            value: (
              <a href={`/app/shipments/${d.shipmentRef}`} className="num">
                {d.shipmentRef}
              </a>
            ),
          },
        ]
      : []),
    ...(d.customerName ? [{ label: 'Customer', value: d.customerName }] : []),
    ...(d.quoteNumber ? [{ label: 'Quote', value: <span className="num">{d.quoteNumber}</span> }] : []),
    ...(d.due ? [{ label: 'Due', value: d.due }] : []),
    ...(d.postingRef ? [{ label: 'Posted as', value: <span className="mono">{d.postingRef}</span> }] : []),
    ...(d.status === 'rejected' && d.rejectedReason
      ? [{ label: 'Not paid because', value: d.rejectedReason }]
      : []),
    { label: 'Checked by', value: 'Accounts Payable Officer' },
  ];
}

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const query = await searchParams;
  const { scope, user } = await requireAppUser(`/app/invoices/${id}`);
  const [tenant, rules, now] = await Promise.all([
    tenantsRepo.getTenant(scope),
    tenantsRepo.getRules(scope),
    businessNow(scope),
  ]);
  const d = await loadDetail(scope, { id, rules, now, timeZone: tenant.timezone });
  if (!d) notFound();
  const actingAs = user.operator ? user.name : null;
  const fullPackage = tenant.package === 'full';
  const badge = STATUS_BADGE[d.status];
  const title = d.headline ?? `${d.supplier} · ${d.number}`;
  const notice = noticeFor(query, d.supplier);
  const decide = decidable(d);
  const inBatch = d.status === 'pending_approval' || d.approval?.batch === true;
  const quoted = d.compared ? (
    d.quoteNumber ? (
      <>
        Compared with quote <span className="num">{d.quoteNumber}</span>
      </>
    ) : (
      'Compared with the quoted cost'
    )
  ) : (
    'No quote to compare with'
  );
  // An invoice flagged only because it was hard to read has nothing to confirm: it is reviewed and
  // corrected on its approval.
  const postAnyway = (block?: boolean) =>
    decide && d.approval && d.failedMessages.length === 0 ? (
      <Button variant="primary" block={block} href={`/app/approvals/${d.approval.id}`}>
        Review and post
      </Button>
    ) : decide && d.approval ? (
      <PostAnywayButton
        approvalId={d.approval.id}
        invoiceId={d.id}
        number={d.number}
        failed={d.failedMessages}
        actingAs={actingAs}
        block={block}
      />
    ) : null;
  const corrected = (className?: string, label?: string) =>
    decide && d.corrected ? (
      <PostCorrectedButton
        invoiceId={d.id}
        from={d.corrected.from}
        to={d.corrected.to}
        actingAs={actingAs}
        className={className}
        label={label}
      />
    ) : null;
  const ask = (className?: string, icon = true) =>
    decide && d.failedMessages.length > 0 ? (
      <AskSupplierButton
        invoiceId={d.id}
        supplier={d.supplier}
        actingAs={actingAs}
        className={className}
        icon={icon}
      />
    ) : null;
  // With failed checks, the posting itself (edit it, or reject it as not for payment) is one link away.
  const openApproval = (block?: boolean) =>
    decide && d.approval && d.failedMessages.length > 0 ? (
      block ? (
        <Button variant="secondary" block href={`/app/approvals/${d.approval.id}`}>
          Open the approval
        </Button>
      ) : (
        // Three actions in the header row at most (DECISIONS UI12): the rest behind More.
        <MoreMenu>
          <MenuLink href={`/app/approvals/${d.approval.id}`}>Open the approval</MenuLink>
        </MoreMenu>
      )
    ) : null;
  // What stands instead of the decision once nothing is left to decide here.
  const standing =
    d.status === 'flagged' && !decide ? (
      d.query?.status === 'pending' ? null : (
        <StatusDot tone="muted">Waiting for the supplier&apos;s answer</StatusDot>
      )
    ) : inBatch && d.approval ? (
      <Button href={`/app/approvals/${d.approval.id}`}>Open today&apos;s batch</Button>
    ) : null;
  const history = (variant: 'desktop' | 'mobile') => (
    <HistorySection
      scope={scope}
      subjectType="supplier_invoice"
      subjectIds={[d.id]}
      timeZone={tenant.timezone}
      variant={variant}
    />
  );

  const desktop = (
    <>
      <header className="sd-head">
        <Breadcrumbs items={[{ label: 'Supplier invoices', href: '/app/invoices' }, { label: d.number }]} />
        <div className="sd-head-row">
          <div className="sd-head-text">
            <div className="page-head-title">
              <h1 className="h1 sd-title">
                <Linked text={title} link={d.duplicateOf} />
              </h1>
              <Badge tone={badge.tone}>{badge.text}</Badge>
            </div>
            <div className="sd-ids">
              <span className="strong">{d.supplier}</span>
              <span className="num">{d.number}</span>
              <span className="c-muted">{d.received}</span>
              {d.due ? <span className="c-muted">Due {d.due}</span> : null}
              {d.shipmentRef ? (
                <span>
                  <a href={`/app/shipments/${d.shipmentRef}`} className="num">
                    {d.shipmentRef}
                  </a>
                  {d.customerName ? <span className="c-muted"> · {d.customerName}</span> : null}
                </span>
              ) : null}
            </div>
          </div>
          <div className="cluster" style={{ gap: 8 }}>
            {corrected()}
            {postAnyway()}
            {ask()}
            {openApproval()}
            {standing}
          </div>
        </div>
        {notice}
      </header>
      <div className="sd-cols">
        <div className="sd-main">
          <section className="sec" aria-label="Lines">
            <div className="sec-head">
              <h2 className="h2">Lines</h2>
              <span className="meta">{quoted}</span>
            </div>
            <Lines d={d} />
          </section>
          <Hint d={d} fullPackage={fullPackage} />
          <Draft d={d} />
          {history('desktop')}
        </div>
        <aside className="sd-aside wide" aria-label="About this invoice">
          <section className="sec">
            <h2 className="h2">Checks</h2>
            <Checks d={d} />
          </section>
          {d.source || d.fileId ? (
            <section className="sec sd-rail">
              <h2 className="h2">Where the numbers come from</h2>
              <Source d={d} />
            </section>
          ) : null}
          <section className="sec sd-rail">
            <h2 className="h2">This invoice</h2>
            <KeyValue items={facts(d)} />
          </section>
        </aside>
      </div>
    </>
  );

  const mobileBody = (
    <>
      {notice}
      <div className="stack" style={{ gap: 6 }}>
        <span className="meta">Checked by Accounts Payable Officer{d.checked ? ` · ${d.checked}` : ''}</span>
        <h1 className="ap-title-m">
          {d.headlineFigure && title.includes(d.headlineFigure) ? (
            <>
              {title.slice(0, title.indexOf(d.headlineFigure))}
              <span className="num c-warn">{d.headlineFigure}</span>
              {title.slice(title.indexOf(d.headlineFigure) + d.headlineFigure.length)}
            </>
          ) : (
            <Linked text={title} link={d.duplicateOf} />
          )}
        </h1>
        <span className="meta num">
          {[d.shipmentRef, d.customerName, d.due ? `due ${d.due}` : null].filter(Boolean).join(' · ')}
        </span>
        {d.headline ? null : (
          <div>
            <Badge tone={badge.tone}>{badge.text}</Badge>
          </div>
        )}
      </div>
      <section className="group" aria-label={`Lines of ${d.number}`}>
        {d.lines.map((l, i) => (
          <div key={i} className="ln">
            <span className="row-main">
              <span className="item-title">{l.description}</span>
              <span
                className={`num ${l.verdict?.tone === 'accent' || l.verdict?.tone === 'warn' ? 'c-warn' : 'meta'}`}
              >
                {[
                  l.qty && l.rate ? `${l.qty} × ${l.rate}` : null,
                  l.verdict?.text.split(' · ')[0]?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="num">{l.amount}</span>
          </div>
        ))}
      </section>
      <dl className="tot-m num" aria-label="Totals">
        <div>
          <dt>Lines</dt>
          <dd>{d.totals.subtotal}</dd>
        </div>
        <div>
          <dt>VAT {d.vatRate}%</dt>
          <dd>{d.totals.vat}</dd>
        </div>
        <div className="sum">
          <dt>Correct total</dt>
          <dd>
            {d.currency} {d.totals.correct}
          </dd>
        </div>
        {d.totals.printed ? (
          <div className={d.totals.gap ? 'c-warn' : undefined}>
            <dt>Total printed on invoice</dt>
            <dd>
              {d.currency} {d.totals.printed}
            </dd>
          </div>
        ) : null}
      </dl>
      {d.totals.gap ? <span className="sr-only">{d.totals.gap}</span> : null}
      <div className="iv-checks-m">
        <Checks d={d} phone />
      </div>
      {d.hint ? (
        fullPackage && d.billingApprovalId ? (
          <a href={`/app/approvals/${d.billingApprovalId}`} className="group item">
            <span className="row-main">
              <span className="item-title">{d.hint.question}</span>
              <span className="meta">{hintLine(d, fullPackage)}</span>
            </span>
            <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
          </a>
        ) : (
          <section className="group item" aria-label="Unbilled cost">
            <span className="row-main">
              <span className="item-title">{d.hint.question}</span>
              <span className="meta">{hintLine(d, fullPackage)}</span>
            </span>
          </section>
        )
      ) : null}
      {d.query ? (
        <a href={`/app/approvals/${d.query.id}`} className="group item">
          <span className="row-main">
            <span className="item-title">Email to {d.supplier}</span>
            <span className="meta">{queryState(d)?.text}</span>
          </span>
          <ChevronRight size={16} strokeWidth={1.8} aria-hidden />
        </a>
      ) : null}
      {d.source || d.fileId ? (
        <details className="group fold">
          <summary>
            <span className="fold-main">
              <span className="item-title">Where the numbers come from</span>
              <span className="meta">{d.source?.label ?? 'The invoice file'}</span>
            </span>
          </summary>
          <div className="fold-body">
            <Source d={d} />
          </div>
        </details>
      ) : null}
      {postAnyway(true)}
      {openApproval(true)}
      {!decide && standing ? <div>{standing}</div> : null}
      {history('mobile')}
    </>
  );

  // Only when it holds a button: an invoice flagged for another reason has neither.
  const bar =
    decide && (d.corrected || d.failedMessages.length > 0) ? (
      <>
        {corrected('bar-side fit', 'Post corrected')}
        {ask('bar-main', false)}
      </>
    ) : undefined;

  return (
    <AppScreen
      active="invoices"
      mainClassName="sd"
      desktop={desktop}
      mobile={{
        title: d.number,
        subtitle: d.supplier,
        back: { href: '/app/invoices', label: 'Back to invoices' },
        body: mobileBody,
        ...(bar ? { actionBar: bar } : {}),
      }}
    />
  );
}
