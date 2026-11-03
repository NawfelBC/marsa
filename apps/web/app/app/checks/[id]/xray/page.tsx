import { CREW } from '@marsa/core/crew';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { formatContainerNumber } from '@marsa/core/shipments';
import { MIN_BOX_CONFIDENCE, mismatchText, swappedDigits, type FieldLocations } from '@marsa/core/xray';
import { Badge, Breadcrumbs, Button, EmptyState, Panel } from '@marsa/ui';
import { Check, FileText, ScanLine, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { AppScreen } from '../../../_shell/screen';
import { MarkCorrectButton, SendCorrectionButton } from '../forms';
import { loadCheck } from '../load';
import type { DocColumn, FieldRow } from '../view';
import { DocThumb, DocumentXray, type XrayChip, type XrayDoc, type XrayField } from './xray-view';

export const metadata: Metadata = { title: 'Document X-ray' };

// Document X-ray (FEATURES-WOW §3, design/screens/DocXray): the check's compared fields drawn on the real
// pages. Two documents side by side (the one that disagrees and one that agrees with the rest), the others
// as "Also checked". Boxes are the stored field locations of each value's evidence quote; nothing is
// placed by guesswork, and a value without a location says so.

const hm = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(
    d,
  );

function Line({ tone, children }: { tone: 'ok' | 'warn'; children: ReactNode }) {
  return (
    <div className="xr-chk">
      {tone === 'ok' ? (
        <Check size={13} strokeWidth={2.4} className="c-ok" aria-hidden />
      ) : (
        <TriangleAlert size={13} strokeWidth={2.2} className="c-warn" aria-hidden />
      )}
      <span>{children}</span>
    </div>
  );
}

export default async function DocumentXrayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const self = `/app/checks/${id}/xray`;
  const check = await loadCheck(id, self);
  const { user, shipment, docs, timeZone, customer, approval, view, open, docWord, issuer } = check;
  const { draft, title, urgency, container, route, context, message, toLine, hint, checkedAt } = check;
  const table = `/app/checks/${id}`;
  const actingAs = user.operator ? user.name : null;

  const rank = (r: FieldRow) => (r.state === 'mismatch' ? 0 : r.state === 'check' ? 1 : 2);
  const rows = [...view.compared].sort((a, b) => rank(a) - rank(b));
  const first = view.openMismatches[0] ?? null;

  // On the stage: the document that disagrees and the first that agrees; with nothing open, the first two.
  const odd = first ? view.columns.find((c) => first.cells.get(c.id)?.odd) : undefined;
  const other = first
    ? view.columns.find((c) => c.id !== odd?.id && first.cells.has(c.id) && !first.cells.get(c.id)?.odd)
    : undefined;
  const staged: DocColumn[] =
    odd && other ? [odd, other] : first ? view.columns.filter((c) => first.cells.has(c.id)).slice(0, 2) : [];
  const stage = staged.length === 2 ? staged : view.columns.slice(0, 2);
  const also = view.columns.filter((c) => !stage.some((s) => s.id === c.id));

  const docOf = (c: DocColumn) => docs.find((d) => d.id === c.id)!;
  const locate = (c: DocColumn, quote: string | null) => {
    if (!quote) return null;
    const at = (docOf(c).fieldLocations as FieldLocations)[quote];
    return at && at.confidence >= MIN_BOX_CONFIDENCE ? { page: at.page, box: at.box } : null;
  };
  const meta = (c: DocColumn) =>
    [c.from ? `From ${c.from}` : null, c.dated ? shortDate(new Date(`${c.dated}T12:00:00Z`), timeZone) : null]
      .filter(Boolean)
      .join(' · ');
  const xdoc = (c: DocColumn): XrayDoc => {
    const d = docOf(c);
    return {
      id: c.id,
      label: c.label,
      meta: meta(c),
      fileUrl: `/api/files/${d.fileId}`,
      pageStart: d.pageStart ?? 1,
      pageEnd: d.pageEnd ?? d.pageStart ?? 1,
    };
  };

  const fields: XrayField[] = rows.map((r) => ({
    id: r.id,
    label: r.label,
    note: r.summary,
    state: r.state === 'mismatch' || r.state === 'check' ? 'bad' : 'ok',
    marks: view.columns
      .filter((c) => r.cells.has(c.id))
      .map((c) => {
        const cell = r.cells.get(c.id)!;
        return { docId: c.id, text: cell.text, at: locate(c, cell.quote) };
      }),
  }));

  const oddText = first && odd ? first.cells.get(odd.id)!.text : null;
  const otherText = first && other ? first.cells.get(other.id)!.text : null;
  const digits = oddText && otherText ? swappedDigits(oddText, otherText) : null;
  const chip: XrayChip | null =
    first && oddText && otherText
      ? { fieldId: first.id, text: mismatchText(oddText, otherText), note: digits ? 'digits swapped' : null }
      : null;

  const concluded = (
    <section className="panel xr-card" aria-label="What the crew concluded">
      <div className="xr-card-h">
        <span className="xr-ic" aria-hidden="true">
          <FileText size={13} strokeWidth={1.8} />
        </span>
        <h2 className="h2">What the crew concluded</h2>
      </div>
      {view.fix ? (
        <Line tone="ok">
          The {view.fix.agreeing.join(' and ')} agree on <strong className="num">{view.fix.value}</strong>.
        </Line>
      ) : null}
      {first && odd && oddText ? (
        <Line tone="warn">
          The {odd.prose} says <strong className="num">{oddText}</strong>
          {digits ? `: the ${digits[0]} and ${digits[1]} look swapped, a typing error.` : '.'}
        </Line>
      ) : null}
      {view.openMismatches.slice(1).map((r) => (
        <Line key={r.id} tone="warn">
          {r.label}: {r.summary}.
        </Line>
      ))}
      {open > 0 ? (
        <Line tone="ok">{hint}</Line>
      ) : (
        <Line tone="ok">
          {view.matchCount} of {view.fieldCount} fields match across the documents.
        </Line>
      )}
    </section>
  );

  const correction =
    approval && message?.body ? (
      <section className="panel xr-card flush" aria-label="Correction request">
        <div className="xr-card-h spread">
          <h2 className="h2">Correction request</h2>
          <span className="meta">Drafted · waiting for you</span>
        </div>
        {toLine ? <div className="xr-to meta">{toLine}</div> : null}
        <p className="xr-letter">{message.body}</p>
      </section>
    ) : null;

  const alsoChecked = also.map((c) => {
    const read = rows.filter((r) => r.cells.has(c.id)).length;
    const cell = first?.cells.get(c.id) ?? null;
    const box = cell ? locate(c, cell.quote) : null;
    return (
      <section key={c.id} className="panel xr-card xr-also" aria-label={`Also checked: ${c.label}`}>
        <DocThumb doc={xdoc(c)} box={box && box.page === (docOf(c).pageStart ?? 1) ? box.box : null} />
        <div className="stack" style={{ gap: 4, minWidth: 0 }}>
          <span className="meta">Also checked</span>
          <span className="xr-also-t">{c.label}</span>
          {cell && first ? (
            <span className={`st num ${cell.odd ? 'c-warn' : 'c-ok'}`}>
              <i />
              {cell.text} ·{' '}
              {cell.odd
                ? `differs from the ${other?.prose ?? 'others'}`
                : `matches the ${other?.prose ?? 'others'}`}
            </span>
          ) : null}
          <span className="meta">
            {[c.from ? `From ${c.from}` : null, `${read} field${read === 1 ? '' : 's'} read`]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      </section>
    );
  });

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
  const send =
    approval && message?.body ? (
      <SendCorrectionButton approvalId={approval.id} next={self} />
    ) : approval ? (
      <Button href={`/app/approvals/${approval.id}`} variant="primary">
        Ask {issuer} to correct {docWord}
      </Button>
    ) : null;

  const empty = stage.length === 0;
  const xray = (variant: 'desktop' | 'phone') =>
    empty ? (
      <Panel>
        <EmptyState title="No documents to show">
          The X-ray draws the compared fields on the documents&apos; pages. This check has none to compare
          yet.
        </EmptyState>
      </Panel>
    ) : (
      <DocumentXray docs={stage.map(xdoc)} fields={fields} chip={chip} variant={variant} />
    );

  const shipmentHref = `/app/shipments/${encodeURIComponent(shipment.ref)}`;
  return (
    <AppScreen
      active="approvals"
      mainClassName="sd"
      desktop={
        <>
          <header className="sd-head">
            <Breadcrumbs
              items={[
                { label: 'Approvals', href: '/app/approvals' },
                { label: 'Document check', href: table },
                { label: 'X-ray' },
              ]}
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
                  {checkedAt ? (
                    <span className="c-muted">
                      Checked by {CREW.documentation_officer.title} · {hm(checkedAt, timeZone)}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="cluster" style={{ gap: 8 }}>
                <div className="seg" role="group" aria-label="View">
                  <a href={table}>Table</a>
                  <a href={self} className="on" aria-current="page">
                    <ScanLine size={13} strokeWidth={1.8} aria-hidden />
                    X-ray
                  </a>
                </div>
                {open > 0 ? markCorrect('secondary', 'Mark as correct') : null}
                {open > 0 ? send : null}
              </div>
            </div>
          </header>
          {xray('desktop')}
          {empty ? null : (
            <div className="xr-cards">
              {concluded}
              {correction}
              {alsoChecked}
            </div>
          )}
        </>
      }
      mobile={{
        title: 'X-ray',
        subtitle: shipment.ref,
        back: { href: table, label: 'Back to the check' },
        body: (
          <>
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
            {xray('phone')}
            {empty ? null : (
              <>
                {concluded}
                {correction}
                {alsoChecked}
              </>
            )}
          </>
        ),
        ...(open > 0 && send
          ? {
              actionBar: (
                <>
                  {markCorrect('secondary', 'Mark as correct')}
                  {approval && message?.body ? (
                    <SendCorrectionButton approvalId={approval.id} next={self} className="bar-main" />
                  ) : (
                    send
                  )}
                </>
              ),
            }
          : {}),
      }}
    />
  );
}
