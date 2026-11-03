import { CREW } from '@marsa/core/crew';
import { shortDate } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import { formatContainerNumber } from '@marsa/core/shipments';
import { Badge, Breadcrumbs, Button, MenuLink, MoreMenu, Section, StatusDot } from '@marsa/ui';
import { Check, ScanLine, TriangleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { AppScreen } from '../../_shell/screen';
import { CorrectValueButton, MarkCorrectButton, SendCorrectionButton } from './forms';
import { loadCheck } from './load';
import type { FieldRow } from './view';

export const metadata: Metadata = { title: 'Document cross-check' };

// The Document cross-check (02 §2.7, design/screens/DocumentCheck, PhoneDocumentCheck): every compared field across the shipment's
// documents, the evidence lines from each document, and the fix in one click. The `[id]` is the
// `resolve_mismatch` approval or one of the check rows. Results come only from `checks` rows.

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
  const {
    user,
    shipment,
    timeZone,
    customer,
    approval,
    view,
    open,
    suspect,
    docWord,
    issuer,
    draft,
    title,
    urgency,
    container,
    route,
    context,
    message,
    toLine,
    hint,
  } = await loadCheck(id, `/app/checks/${id}`);
  const query = await searchParams;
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

  // The same fields drawn on the documents' pages (FEATURES-WOW §3).
  const xrayButton = (
    <Button href={`/app/checks/${id}/xray`} variant="ghost">
      <ScanLine size={14} strokeWidth={1.8} aria-hidden />
      X-ray
    </Button>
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
                  {xrayButton}
                  {markCorrect('secondary', 'Mark as correct')}
                  {approval && message?.body ? (
                    <SendCorrectionButton approvalId={approval.id} next={self} />
                  ) : (
                    askButton('md', `Ask ${issuer} to correct ${docWord}`)
                  )}
                  {/* Three actions in the row at most (DECISIONS UI12); editing the draft is one step away. */}
                  {approval ? (
                    <MoreMenu>
                      <MenuLink href={`/app/approvals/${approval.id}`}>Edit request</MenuLink>
                    </MoreMenu>
                  ) : null}
                </div>
              ) : view.columns.length > 0 ? (
                xrayButton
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
                  {markCorrect('secondary', 'Mark as correct')}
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
