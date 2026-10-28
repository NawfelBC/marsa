import { AE } from '@marsa/core/country';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { documentDeadline, formatContainerNumber } from '@marsa/core/shipments';
import { approvalsRepo, documentsRepo, organizationsRepo, shipmentsRepo, tenantsRepo } from '@marsa/db';
import {
  Button,
  Card,
  CardHeader,
  Chip,
  DataTable,
  Inset,
  MobileSection,
  Stack,
  type Column,
} from '@marsa/ui/legacy';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { AppScreen } from '../../_shell/screen';
import { CorrectValueButton, MarkCorrectButton, SendCorrectionButton } from './forms';
import { buildCheckView, type CheckView, type FieldRow } from './view';

export const metadata: Metadata = { title: 'Document cross-check' };

// The Document cross-check (02 §2.7, DocumentCheck mockup): every compared field across the shipment's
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

function chipFor(row: FieldRow) {
  const tone =
    row.state === 'match' || row.state === 'corrected' ? 'ok' : row.state === 'accepted' ? 'muted' : 'warn';
  return (
    <Chip tone={tone} dot>
      {row.chip}
    </Chip>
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
    <Chip tone="ok" role="status">
      Saved. The crew will remember it, and the documents are being checked again.
    </Chip>
  ) : query.accepted ? (
    <Chip tone="ok" role="status">
      Marked as correct. The correction request was withdrawn.
    </Chip>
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
        style={size === 'md' ? { flex: 1.6 } : undefined}
      >
        {label}
      </Button>
    ) : null;

  const columns: Column<FieldRow>[] = [
    { key: 'field', header: 'Field', render: (r) => r.label },
    ...view.columns.map((c) => ({
      key: c.id,
      header: c.label,
      mono: false,
      wrap: true,
      render: (r: FieldRow) => {
        const cell = r.cells.get(c.id);
        const text = cell?.text ?? '—';
        return (
          <span
            className={[r.mono ? 'm-mono' : 'm-num', cell?.odd ? 'dc-odd' : ''].filter(Boolean).join(' ')}
          >
            {text}
          </span>
        );
      },
    })),
    { key: 'result', header: 'Result', render: chipFor },
  ];

  const previews = view.previews.map((p) => (
    <Card as="section" key={p.column.id} aria-label={p.column.label}>
      <Stack gap={12}>
        <CardHeader
          title={p.column.label}
          titleAs="h3"
          action={
            <Chip tone="muted">
              {[
                p.column.from ? `from ${p.column.from}` : null,
                p.column.dated
                  ? shortDate(new Date(`${p.column.dated}T12:00:00Z`), timeZone)
                  : shortDate(p.column.received, timeZone),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Chip>
          }
        />
        <Inset className="dc-lines" style={{ padding: 16 }}>
          {p.lines.map((l) => (
            <Line key={l.text} text={l.text} marks={l.marks} />
          ))}
        </Inset>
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
      </Stack>
    </Card>
  ));

  const suggestion = fixText ? (
    <Card as="section" glow aria-label="Suggested fix">
      <Stack gap={12}>
        <h3 className="m-h3">Suggested fix</h3>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7 }}>{fixText}</p>
        {message?.body ? (
          <Inset style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
            {toLine ? `${toLine}\n` : ''}
            {message.body}
          </Inset>
        ) : approval?.evidence.missingRecipient ? (
          <p className="m-meta" style={{ margin: 0 }}>
            No contact address for the {issuer}: open the request to add one.
          </p>
        ) : null}
        {approval && message?.body ? <SendCorrectionButton approvalId={approval.id} next={self} /> : null}
      </Stack>
    </Card>
  ) : null;

  const review = view.needsReview.length ? (
    <Card as="section" aria-label="Needs a person">
      <Stack gap={10}>
        <CardHeader title="Needs a person" titleAs="h3" />
        <p className="m-meta" style={{ margin: 0 }}>
          These values were too unclear to use in the comparison. Confirm or correct them from the document.
        </p>
        {view.needsReview.map((d) => (
          <div key={d.id} className="m-head" style={{ gap: 12 }}>
            <span style={{ fontSize: 13.5 }}>
              <strong>{d.label}</strong>:{' '}
              {d.fields.map((f) => `${f.label.toLowerCase()} (read: ${f.current})`).join(', ')}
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
      </Stack>
    </Card>
  ) : null;

  const comparedHead = `Compared across ${view.columns.length} document${view.columns.length === 1 ? '' : 's'}`;
  const more = view.moreMatches.length
    ? `${view.moreMatches.length} more field${view.moreMatches.length === 1 ? '' : 's'} match: ${view.moreMatches.join(', ')}.`
    : null;

  return (
    <AppScreen
      active="approvals"
      desktop={
        <>
          <Stack gap={10}>
            <nav className="m-crumbs" aria-label="Breadcrumb">
              <a href="/app/approvals">Approvals</a>
              <span aria-hidden="true">/</span>
              <span>Document cross-check</span>
            </nav>
            <div className="m-head" style={{ alignItems: 'flex-end' }}>
              <Stack gap={8}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-2)' }}>
                  Documentation Officer · assists your documentation team
                </span>
                <div className="m-cluster" style={{ gap: 10 }}>
                  <h1 className="m-h1">{title}</h1>
                  {urgency ? (
                    <Chip tone="warn" dot>
                      {urgency}
                    </Chip>
                  ) : null}
                </div>
                <p className="m-sub">
                  {context}
                  {container ? (
                    <>
                      {' · container '}
                      <span className="m-mono">{formatContainerNumber(container)}</span>
                    </>
                  ) : null}
                </p>
              </Stack>
              {open > 0 ? (
                <div className="m-cluster" style={{ gap: 8 }}>
                  <MarkCorrectButton
                    id={id}
                    checkIds={view.openMismatches.map((r) => r.id)}
                    label={`Mark ${docWord} as correct`}
                    docLabel={`${draft ? 'draft ' : ''}${docWord}`}
                    actingAs={actingAs}
                    variant="ghost"
                  />
                  {askButton('lg', `Ask ${issuer} to correct ${docWord}`)}
                </div>
              ) : null}
            </div>
            {notice}
          </Stack>
          {review}
          <ComparisonCard view={view} head={comparedHead} more={more} columns={columns} />
          {previews.length || suggestion ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                gap: 16,
                // Each card keeps its own height: stretched to "Suggested fix", the source cards
                // left their "Correct a value" button floating under empty space.
                alignItems: 'start',
              }}
            >
              {previews}
              {suggestion}
            </div>
          ) : null}
        </>
      }
      mobile={{
        title: 'Document cross-check',
        subtitle: `${shipment.ref} · Documentation Officer`,
        back: { href: approval ? `/app/approvals/${approval.id}` : '/app/approvals', label: 'Back' },
        body: (
          <>
            {notice}
            <MobileHero
              view={view}
              title={title}
              urgency={urgency}
              context={[customer ? displayOrganizationName(customer.name) : null, route]
                .filter(Boolean)
                .join(' · ')}
              container={container ? formatContainerNumber(container) : null}
              docWord={docWord}
            />
            {suggestion}
            <MobileSection
              title={comparedHead}
              aside={
                <span className="mm-meta">
                  {view.matchCount} of {view.fieldCount} match
                </span>
              }
            >
              <div className="mm-list">
                {view.rows.map((r) => (
                  <div key={r.id} className="mm-item" style={{ flexDirection: 'column', gap: 0 }}>
                    <div className="mm-item-top" style={{ width: '100%' }}>
                      <span className="mm-title">{r.label}</span>
                      {chipFor(r)}
                    </div>
                    {r.state === 'mismatch' || r.state === 'check' ? (
                      <div className="dc-vals" style={{ width: '100%' }}>
                        {view.columns
                          .filter((c) => r.cells.has(c.id))
                          .map((c) => (
                            <div key={c.id} className={`dc-val${r.cells.get(c.id)!.odd ? ' is-odd' : ''}`}>
                              <span>{c.short}</span>
                              <b>{r.cells.get(c.id)!.text}</b>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <span className={`mm-desc${r.mono ? ' m-mono' : ''}`} style={{ marginTop: 4 }}>
                        {r.summary}
                      </span>
                    )}
                  </div>
                ))}
              </div>
              {more ? <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>{more}</span> : null}
            </MobileSection>
            {previews.length ? <MobileSection title="Source documents">{previews}</MobileSection> : null}
          </>
        ),
        ...(open > 0
          ? {
              actionBar: (
                <>
                  <MarkCorrectButton
                    id={id}
                    checkIds={view.openMismatches.map((r) => r.id)}
                    label={`${docWord === 'B/L' ? 'B/L' : 'It'} is correct`}
                    docLabel={`${draft ? 'draft ' : ''}${docWord}`}
                    actingAs={actingAs}
                    variant="secondary"
                  />
                  {askButton('md', `Ask ${issuer} to fix`)}
                </>
              ),
            }
          : {}),
      }}
    />
  );
}

function ComparisonCard({
  view,
  head,
  more,
  columns,
}: {
  view: CheckView;
  head: string;
  more: string | null;
  columns: Column<FieldRow>[];
}) {
  return (
    <Card as="section" aria-label="Field comparison">
      <Stack gap={12}>
        <div className="m-head">
          <h2 className="m-h2">{head}</h2>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>
            <span className="m-num" style={{ color: 'var(--text)', fontWeight: 700 }}>
              {view.matchCount} of {view.fieldCount}
            </span>{' '}
            fields match
          </span>
        </div>
        <DataTable
          caption="Fields compared across the documents"
          rows={view.rows}
          rowKey={(r) => r.id}
          columns={columns}
          rowClassName={(r) => (r.state === 'mismatch' ? 'is-mismatch' : undefined)}
          empty={<span className="m-meta">No field appears on two documents yet.</span>}
        />
        {more ? <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>{more}</span> : null}
      </Stack>
    </Card>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function MobileHero({
  view,
  title,
  urgency,
  context,
  container,
  docWord,
}: {
  view: CheckView;
  title: string;
  urgency: string | null;
  context: string;
  container: string | null;
  docWord: string;
}) {
  const first = view.openMismatches[0];
  const suspect = view.fix?.suspect ?? null;
  const odd = first && suspect ? first.cells.get(suspect.id) : undefined;
  return (
    <section
      className="mm-card dc-hero"
      aria-label="Mismatch"
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      {urgency ? (
        <Chip tone="warn" dot style={{ alignSelf: 'flex-start' }}>
          {urgency}
        </Chip>
      ) : null}
      <h1 className="mm-h1" style={{ fontSize: 23 }}>
        {title}
      </h1>
      {first && odd && view.fix ? (
        <div style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
          <div className="dc-val is-odd dc-big">
            <span>{capital(suspect!.prose)}</span>
            <b>{odd.text}</b>
          </div>
          <div className="dc-val dc-big">
            <span>{capital(view.fix.agreeing.join(', '))}</span>
            <b>{view.fix.value}</b>
          </div>
        </div>
      ) : null}
      <span style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.5 }}>
        {view.fix?.swapped ? `Looks like swapped digits on the ${docWord}. ` : ''}
        {context}
        {container ? (
          <>
            {' · '}
            <span className="m-mono">{container}</span>
          </>
        ) : null}
      </span>
    </section>
  );
}
