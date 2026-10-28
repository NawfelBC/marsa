import { CREW } from '@marsa/core/crew';
import { AE } from '@marsa/core/country';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { documentDeadline, formatContainerNumber } from '@marsa/core/shipments';
import { approvalsRepo, documentsRepo, organizationsRepo, shipmentsRepo, tenantsRepo } from '@marsa/db';
import { Badge, Breadcrumbs, Button, Section, StatusDot } from '@marsa/ui';
import { Check, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { CorrectValueButton, MarkCorrectButton, SendCorrectionButton } from './forms';
import { buildCheckView, type FieldRow } from './view';

export const metadata: Metadata = { title: 'Document cross-check' };

// The Document cross-check (02 §2.7, design/screens/DocumentCheck, PhoneDocumentCheck): every compared field across the shipment's
// documents, the evidence lines from each document, and the fix in one click. The `[id]` is the
// `resolve_mismatch` approval or one of the check rows. Results come only from `checks` rows.

const ISSUER: Record<string, string> = {
  bill_of_lading: 'carrier',
  sea_waybill: 'carrier',
  air_waybill: 'airline',
  arrival_notice: 'carrier',
  delivery_order: 'carrier',
  commercial_invoice: 'shipper',
  packing_list: 'shipper',
  certificate_of_origin: 'shipper',
};
const SHORT_DOC: Record<string, string> = {
  bill_of_lading: 'B/L',
  sea_waybill: 'waybill',
  air_waybill: 'AWB',
  commercial_invoice: 'invoice',
  packing_list: 'packing list',
  certificate_of_origin: 'certificate',
  arrival_notice: 'arrival notice',
  delivery_order: 'delivery order',
};

/** The Result column: "Match" in green, a problem in amber with its icon. */
function Result({ row }: { row: FieldRow }) {
  const ok = row.state === 'match' || row.state === 'corrected';
  const muted = row.state === 'accepted';
  return (
    <span className={`res ${ok ? 'c-ok' : muted ? 'c-muted' : 'c-warn'}`}>
      {ok || muted ? null : <TriangleAlert size={13} strokeWidth={2} aria-hidden />}
      {row.chip}
    </span>
  );
}

/** A document line with the mismatching values marked. */
function Line({ text, marks }: { text: string; marks: string[] }) {
  if (marks.length === 0) return <span>{text}</span>;
  const parts: ReactNode[] = [];
  let rest = text;
  for (const m of marks) {
    const at = rest.indexOf(m);
    if (at < 0) continue;
    parts.push(rest.slice(0, at), <mark key={parts.length}>{m}</mark>);
    rest = rest.slice(at + m.length);
  }
  parts.push(rest);
  return <span>{parts}</span>;
}

export default async function DocumentCheckPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ accepted?: string; sent?: string; corrected?: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { scope, user } = await requireAppUser(`/app/checks/${id}`);
  const shipmentId = await documentsRepo.shipmentOfCheck(scope, id);
  if (!shipmentId) notFound();
  const [shipment, rows, docs, pending, tenant, now, query] = await Promise.all([
    shipmentsRepo.getShipment(scope, shipmentId),
    documentsRepo.crossCheckRows(scope, shipmentId),
    documentsRepo.latestDocuments(scope, shipmentId),
    documentsRepo.pendingMismatchApprovals(scope, shipmentId),
    tenantsRepo.getTenant(scope),
    businessNow(scope),
    searchParams,
  ]);
  if (!shipment) notFound();
  const timeZone = tenant.timezone;
  const customer = shipment.customerId
    ? await organizationsRepo.getOrganization(scope, shipment.customerId)
    : null;
  const approval = pending[0] ? await approvalsRepo.getApproval(scope, pending[0].id) : null;
  const view = buildCheckView(rows, docs, { shipperId: shipment.shipperId, customerId: shipment.customerId });

  const open = view.openMismatches.length;
  const suspect = view.fix?.suspect ?? null;
  // With no majority the draft is the document to correct, as the Documentation Officer decides (B54).
  const draftInMismatch = docs.find((d) => d.isDraft && view.openMismatches.some((r) => r.cells.has(d.id)));
  const suspectDoc = suspect ? docs.find((d) => d.id === suspect.id) : (draftInMismatch ?? null);
  const docWord = suspectDoc ? (SHORT_DOC[suspectDoc.docType] ?? 'document') : 'document';
  const issuer = suspectDoc ? (ISSUER[suspectDoc.docType] ?? 'sender') : 'sender';
  const draft = suspectDoc?.isDraft === true;
  const title =
    open === 0
      ? view.fieldCount > 0 && view.matchCount === view.fieldCount
        ? `All ${view.fieldCount} fields match`
        : 'Nothing to fix'
      : `${open} mismatch${open === 1 ? '' : 'es'} ${draft ? `before the ${docWord} is final` : `on ${shipment.ref}`}`;
  const deadline = documentDeadline(shipment, now);
  const urgency =
    open > 0 && deadline ? `Fix before ${shortDate(deadline.at, timeZone)} ${deadline.event}` : null;
  const container = shipment.containers[0]?.number ?? null;
  const route = [shipment.originName, shipment.destinationName].filter(Boolean).join(' → ');
  const context = [shipment.ref, customer ? displayOrganizationName(customer.name) : null, route]
    .filter(Boolean)
    .join(' · ');
  const message = approval?.payload.message as {
    to?: Array<{ email: string; name: string | null }>;
    body?: string;
  } | null;
  const toLine = message?.to?.[0]
    ? `To: ${message.to[0].name ?? message.to[0].email}${approval?.evidence.recipient ? `, ${String(approval.evidence.recipient)}` : ''}`
    : null;
  const hint =
    draft && suspectDoc?.docType === 'bill_of_lading'
      ? AE.correctionHints.draftBillOfLading
      : AE.correctionHints.default;
  const self = `/app/checks/${id}`;
  const actingAs = user.operator ? user.name : null;
  const notice = query.corrected ? (
    <p className="ap-note" role="status">
      <StatusDot tone="ok">
        Saved. The crew will remember it, and the documents are being checked again.
      </StatusDot>
    </p>
  ) : query.accepted ? (
    <p className="ap-note" role="status">
      <StatusDot tone="ok">Marked as correct. The correction request was withdrawn.</StatusDot>
    </p>
  ) : null;

  const fixText = view.fix ? (
    <>
      The {view.fix.agreeing.join(' and ')} agree on <strong>{view.fix.value}</strong>.
      {view.fix.swapped && suspect ? ` The ${suspect.prose} looks like a typing error.` : ''} {hint}
    </>
  ) : open > 0 ? (
    <>
      The documents disagree and none of them is outvoted. Ask the {issuer} which value is right. {hint}
    </>
  ) : null;

  const askButton = (size: 'lg' | 'md', label: string) =>
    approval ? (
      <Button
        href={`/app/approvals/${approval.id}`}
        variant="primary"
        size={size === 'lg' ? 'lg' : 'md'}
        className={size === 'md' ? 'bar-main' : undefined}
      >
        {label}
      </Button>
    ) : null;

  // Mismatches first, then what needs a check, then the matches (design: "the mismatch row first").
  const rank = (r: FieldRow) => (r.state === 'mismatch' ? 0 : r.state === 'check' ? 1 : 2);
  const fieldRows = [...view.rows].sort((a, b) => rank(a) - rank(b));
  const columnMeta = (c: (typeof view.columns)[number]) =>
    [c.from ? `From ${c.from}` : null, c.dated ? shortDate(new Date(`${c.dated}T12:00:00Z`), timeZone) : null]
      .filter(Boolean)
      .join(' · ');

  const comparison = (
    <section className="sec" aria-label="Field comparison">
      <div className="sec-head">
        <div>
          <h2 className="h2">Compared fields</h2>
          <span className="meta num">
            {view.matchCount} of {view.fieldCount} match
          </span>
        </div>
        <span className="meta">{`Checked by ${CREW.documentation_officer.title}`}</span>
      </div>
      <div className="panel tbl-wrap" tabIndex={0}>
        <table className="cmp">
          <caption className="sr-only">Fields compared across the documents</caption>
          <thead>
            <tr>
              <th scope="col" style={{ width: '18%' }}>
                Field
              </th>
              {view.columns.map((c) => (
                <th scope="col" key={c.id}>
                  <b>{c.label}</b>
                  {columnMeta(c)}
                </th>
              ))}
              <th scope="col" style={{ width: '18%' }}>
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {fieldRows.length === 0 ? (
              <tr>
                <td colSpan={view.columns.length + 2} className="meta">
                  No field appears on two documents yet.
                </td>
              </tr>
            ) : (
              fieldRows.map((r) => (
                <tr key={r.id} className={r.state === 'mismatch' ? 'bad' : undefined}>
                  <td>{r.label}</td>
                  {view.columns.map((c) => {
                    const cell = r.cells.get(c.id);
                    return (
                      <td
                        key={c.id}
                        className={[
                          cell ? (r.mono ? 'mono' : 'num') : 'c-muted',
                          cell?.odd ? 'c-warn odd' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {cell?.text ?? 'Not on document'}
                      </td>
                    );
                  })}
                  <td>
                    <Result row={r} />
                  </td>
                </tr>
              ))
            )}
            {view.moreMatches.length ? (
              <tr>
                <td colSpan={view.columns.length + 2} className="cmp-more">
                  {view.moreMatches.length} more matching {view.moreMatches.length === 1 ? 'field' : 'fields'}
                  : {view.moreMatches.join(', ')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );

  const letter = message?.body ? (
    <div className="panel">
      {toLine ? <div className="ap-to">{toLine}</div> : null}
      <p className="ap-text" style={{ padding: 16 }}>
        {message.body}
      </p>
    </div>
  ) : approval?.evidence.missingRecipient ? (
    <p className="meta" style={{ margin: 0 }}>
      No contact address for the {issuer}: open the request to add one.
    </p>
  ) : null;

  const correction = fixText ? (
    <section className="sec dc-col" aria-label="Suggested fix">
      <h2 className="h2">Correction request</h2>
      <p className="dc-why">{fixText}</p>
      {letter}
    </section>
  ) : null;

  const sources = view.previews.length ? (
    <section className="sec dc-col" aria-label="Where the numbers come from">
      <h2 className="h2">Where the numbers come from</h2>
      {view.previews.map((p) => (
        <div key={p.column.id} className="panel evidence-box" aria-label={p.column.label} role="group">
          <span className="meta">{[p.column.label, columnMeta(p.column)].filter(Boolean).join(' · ')}</span>
          <p className="dc-lines mono">
            {p.lines.map((l) => (
              <Line key={l.text} text={l.text} marks={l.marks} />
            ))}
          </p>
          {p.correctable.length ? (
            <div>
              <CorrectValueButton
                id={id}
                documentId={p.column.id}
                docLabel={p.column.label}
                fields={p.correctable}
                actingAs={actingAs}
              />
            </div>
          ) : null}
        </div>
      ))}
    </section>
  ) : null;

  const review = view.needsReview.length ? (
    <Section title="Needs a person">
      <p className="meta" style={{ margin: 0 }}>
        These values were too unclear to use in the comparison. Confirm or correct them from the document.
      </p>
      <div className="panel">
        {view.needsReview.map((d) => (
          <div key={d.id} className="doc">
            <span className="doc-main">
              <span className="doc-name">{d.label}</span>
              <span className="meta">
                {d.fields.map((f) => `${f.label.toLowerCase()} (read: ${f.current})`).join(', ')}
              </span>
            </span>
            <CorrectValueButton
              id={id}
              documentId={d.id}
              docLabel={d.label}
              fields={d.fields}
              actingAs={actingAs}
            />
          </div>
        ))}
      </div>
    </Section>
  ) : null;

  const shipmentHref = `/app/shipments/${encodeURIComponent(shipment.ref)}`;
  const markCorrect = (variant: 'ghost' | 'secondary', label: string) => (
    <MarkCorrectButton
      id={id}
      checkIds={view.openMismatches.map((r) => r.id)}
      label={label}
      docLabel={`${draft ? 'draft ' : ''}${docWord}`}
      actingAs={actingAs}
      variant={variant}
    />
  );

  const first = view.openMismatches[0];
  const mobileFirst = first ? (
    <section className="sec" aria-label={first.label}>
      <div className="sec-head">
        <h2 className="h2">{first.label}</h2>
        <span className="res c-warn">{first.chip}</span>
      </div>
      <div className="group">
        {view.columns
          .filter((c) => first.cells.has(c.id))
          .map((c) => {
            const cell = first.cells.get(c.id)!;
            return (
              <div key={c.id} className={cell.odd ? 'cmp-m odd' : 'cmp-m'}>
                <span className="doc-main">
                  <span className="cmp-m-doc">{c.label}</span>
                  {columnMeta(c) ? <span className="meta">{columnMeta(c)}</span> : null}
                </span>
                <span className={first.mono ? 'mono cmp-m-val' : 'num cmp-m-val'}>{cell.text}</span>
              </div>
            );
          })}
      </div>
    </section>
  ) : null;

  return (
    <AppScreen
      active="approvals"
      mainClassName="sd"
      desktop={
        <>
          <header className="sd-head">
            <Breadcrumbs
              items={[{ label: 'Approvals', href: '/app/approvals' }, { label: 'Document check' }]}
            />
            <div className="sd-head-row">
              <div className="sd-head-text">
                <div className="page-head-title">
                  <h1 className="h1 sd-title">{title}</h1>
                  {urgency ? <Badge tone="warn">{urgency}</Badge> : null}
                </div>
                <div className="sd-ids">
                  <a href={shipmentHref} className="num sd-ref">
                    {shipment.ref}
                  </a>
                  {customer ? <span>{displayOrganizationName(customer.name)}</span> : null}
                  {route ? <span className="c-muted">{route}</span> : null}
                  {container ? (
                    <span>
                      <span className="c-muted">Container</span>{' '}
                      <span className="mono">{formatContainerNumber(container)}</span>
                    </span>
                  ) : null}
                </div>
              </div>
              {open > 0 ? (
                <div className="cluster" style={{ gap: 8 }}>
                  {markCorrect('ghost', `Mark ${docWord} as correct`)}
                  {approval ? <Button href={`/app/approvals/${approval.id}`}>Edit request</Button> : null}
                  {approval && message?.body ? (
                    <SendCorrectionButton approvalId={approval.id} next={self} />
                  ) : (
                    askButton('md', `Ask ${issuer} to correct ${docWord}`)
                  )}
                </div>
              ) : null}
            </div>
            {notice}
          </header>
          {review}
          {comparison}
          {correction || sources ? (
            <div className="dc-cols">
              {correction}
              {sources}
            </div>
          ) : null}
        </>
      }
      mobile={{
        title: 'Document check',
        subtitle: shipment.ref,
        back: {
          href: approval ? `/app/approvals/${approval.id}` : '/app/approvals',
          label: 'Back to approvals',
        },
        body: (
          <>
            {notice}
            <div className="stack" style={{ gap: 8 }}>
              <span className="meta">{context}</span>
              <h1 className="ap-title-m">{title}</h1>
              {urgency ? (
                <div>
                  <Badge tone="warn" className="lg">
                    {urgency}
                  </Badge>
                </div>
              ) : null}
            </div>
            {review}
            {mobileFirst}
            <details className="group fold dc-matches">
              <summary>
                <span className="fold-disc ok" aria-hidden="true">
                  <Check size={13} strokeWidth={2.4} />
                </span>
                <span className="fold-main">
                  <span className="item-title num">
                    {view.matchCount} of {view.fieldCount} fields match
                  </span>
                  <span className="meta">
                    {fieldRows
                      .filter((r) => r.state === 'match')
                      .slice(0, 4)
                      .map((r) => r.label)
                      .join(', ')}
                    {view.matchCount > 4 ? '…' : ''}
                  </span>
                </span>
              </summary>
              <div className="fold-body">
                {fieldRows.map((r) => (
                  <div key={r.id} className="cmp-m">
                    <span className="doc-main">
                      <span className="cmp-m-doc">{r.label}</span>
                      <span className={r.mono ? 'meta mono' : 'meta'}>{r.summary}</span>
                    </span>
                    <Result row={r} />
                  </div>
                ))}
              </div>
            </details>
            {fixText ? (
              <section className="sec" aria-label="Suggested fix">
                <h2 className="h2">Correction request</h2>
                {letter}
                <span className="meta">{fixText}</span>
                {approval ? (
                  <div>
                    <Button size="sm" href={`/app/approvals/${approval.id}`}>
                      Edit request
                    </Button>
                  </div>
                ) : null}
              </section>
            ) : null}
            {sources ? (
              // The phone folds the source lines away; "Correct a value" lives there.
              <details className="group fold">
                <summary>
                  <span className="fold-main">
                    <span className="item-title">Where the numbers come from</span>
                    <span className="meta">{view.previews.map((p) => p.column.label).join(', ')}</span>
                  </span>
                </summary>
                <div className="fold-body">{sources}</div>
              </details>
            ) : null}
          </>
        ),
        ...(open > 0
          ? {
              actionBar: (
                <>
                  {markCorrect('secondary', `${docWord === 'B/L' ? 'B/L' : 'It'} is correct`)}
                  {approval && message?.body ? (
                    <SendCorrectionButton approvalId={approval.id} next={self} className="bar-main" />
                  ) : (
                    askButton('md', `Ask ${issuer} to fix`)
                  )}
                </>
              ),
            }
          : {}),
      }}
    />
  );
}
