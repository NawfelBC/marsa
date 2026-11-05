import { forwardedSenderNote } from '@marsa/core/forwarding';
import { formatNumber } from '@marsa/core/format';
import { CLASSIFICATION_LABEL } from '@marsa/core/inbound';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { sanitizeEmailHtml } from '@marsa/integrations';
import { Badge, Button, EmptyState, Notice, type Tone } from '@marsa/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Check, FileText, History, Inbox, Link2, Mail, MessageCircle, TriangleAlert } from 'lucide-react';
import { StartTenderButton } from '../../tenders/forms';
import { DismissEmailButton, LinkEmailForm, RelinkButton, RetryEmailButton } from '../[id]/forms';
import { ListScroll } from '../../_components/list-scroll';
import type { InboxData, MessageData } from '../_lib/load';
import { rowFacts } from '../_lib/load';
import { inboxHref, type InboxQuery, type InboxView } from '../_lib/list-query';
import {
  inboxTags,
  isUnlinked,
  markValues,
  phoneLine,
  rowTime,
  waitsForYou,
  whatMarsaDid,
  type MessageFacts,
} from '../_lib/view';

// The inbox (design/screens/Inbox, PhoneInbox): every email and WhatsApp message the crew read, what it
// did with each, and the ones that need a person. Desktop: the list beside the open message; phone: the
// list, then the message on its own page.

type Row = InboxData['list']['rows'][number];

const DESKTOP_VIEWS: Array<{ key: InboxView; label: string; count?: 'review' | 'unlinked' }> = [
  { key: 'all', label: 'All' },
  { key: 'review', label: 'Needs a person', count: 'review' },
  { key: 'linked', label: 'Linked' },
  { key: 'unlinked', label: 'Unlinked', count: 'unlinked' },
];
const PHONE_VIEWS: Array<{ key: InboxView; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'email', label: 'Emails' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'review', label: 'Needs a person' },
];

const sender = (m: {
  fromName: string | null;
  organizationName: string | null;
  fromAddress: string | null;
}) => m.fromName ?? m.organizationName ?? m.fromAddress ?? 'Unknown sender';

/** The row's second line: an email's subject, a chat's words. */
function rowText(r: Row): string {
  if (r.channel === 'whatsapp') return r.preview?.trim() || 'WhatsApp message';
  return r.subject?.trim() || '(no subject)';
}

export function messageTitle(m: { channel: string; subject: string | null; fromName: string | null }) {
  if (m.channel === 'whatsapp') return `WhatsApp from ${m.fromName ?? 'a customer'}`;
  return m.subject?.trim() || '(no subject)';
}

/** "Operations Coordinator linked 312 emails and messages today. 4 need a person." */
/** No message at all yet (not a filter that matched none): the filters describe nothing. */
function noMessagesYet(data: InboxData, query: InboxQuery): boolean {
  return query.view === 'all' && data.list.total === 0;
}

export function inboxSummary(counts: InboxData['counts']): string {
  const linked = `Operations Coordinator linked ${formatNumber(counts.linkedToday)} email${counts.linkedToday === 1 ? '' : 's'} and messages today.`;
  if (counts.review === 0) return `${linked} Nothing needs a person.`;
  return `${linked} ${formatNumber(counts.review)} need${counts.review === 1 ? 's' : ''} a person.`;
}

export function InboxTabs({ query, counts }: { query: InboxQuery; counts: InboxData['counts'] }) {
  return (
    <nav className="tabs" aria-label="Filter messages">
      {DESKTOP_VIEWS.map((v) => {
        const on = v.key === query.view;
        const n = v.count ? counts[v.count] : 0;
        return (
          <a
            key={v.key}
            href={inboxHref(query, { view: v.key })}
            className={on ? 'on' : undefined}
            aria-current={on ? 'page' : undefined}
          >
            {v.label}
            {n > 0 ? (
              <>
                {' '}
                <span className="num">{formatNumber(n)}</span>
              </>
            ) : null}
          </a>
        );
      })}
    </nav>
  );
}

function emptyFor(view: InboxView) {
  const title =
    view === 'review'
      ? 'Nothing needs a person'
      : view === 'unlinked'
        ? 'Every shipment email is linked'
        : view === 'linked'
          ? 'No email is linked to a shipment yet'
          : view === 'whatsapp'
            ? 'No WhatsApp messages yet'
            : 'No emails or messages yet';
  const text =
    view === 'review' || view === 'unlinked'
      ? 'Nothing to sort. The Operations Coordinator placed every email.'
      : 'The Operations Coordinator reads every email and message as it arrives.';
  return (
    <EmptyState icon={<Inbox size={18} strokeWidth={1.8} aria-hidden />} title={title}>
      {text}
    </EmptyState>
  );
}

function rangeText(list: InboxData['list']): string {
  if (list.total === 0) return '';
  const first = (list.page - 1) * list.pageSize + 1;
  const last = first + list.rows.length - 1;
  return `${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(list.total)}`;
}

/** The desktop list beside the open message. */
export function InboxList({
  data,
  query,
  selectedId,
  now,
  timeZone,
}: {
  data: InboxData;
  query: InboxQuery;
  selectedId: string | null;
  now: Date;
  timeZone: string;
}) {
  const { list } = data;
  return (
    <section id="inbox-list" className="inb-list" aria-label="Messages">
      <ListScroll listId="inbox-list" rowSelector="a.inb-row" />
      {list.rows.length === 0 ? (
        <div className="inb-list-empty">{emptyFor(query.view)}</div>
      ) : (
        list.rows.map((r) => {
          const facts = rowFacts(r);
          const on = r.id === selectedId;
          return (
            // A client-side navigation (no page load, no scroll to the top) so the list stays put
            // while the message beside it changes; ListScroll covers the remount.
            <Link
              key={r.id}
              href={inboxHref(query, { id: r.id })}
              prefetch={false}
              scroll={false}
              className={on ? 'inb-row on' : 'inb-row'}
              aria-current={on ? 'true' : undefined}
            >
              <span className={waitsForYou(facts) ? 'inb-dot wait' : 'inb-dot'} aria-hidden="true" />
              {waitsForYou(facts) ? <span className="sr-only">Waits for you. </span> : null}
              <span className="inb-row-main">
                <span className="inb-row-top">
                  <span className="inb-from">
                    {r.channel === 'whatsapp' ? (
                      <MessageCircle
                        size={13}
                        strokeWidth={2}
                        role="img"
                        aria-label="WhatsApp"
                        className="c-ok"
                      />
                    ) : null}
                    {sender(r)}
                  </span>
                  <span className="meta num">{rowTime(r.receivedAt, now, timeZone)}</span>
                </span>
                <span className="inb-row-text" dir="auto">
                  {rowText(r)}
                </span>
                <Tags facts={facts} />
              </span>
            </Link>
          );
        })
      )}
      <footer className="inb-list-foot">
        <span className="meta num">{rangeText(list)}</span>
        {list.pageCount > 1 ? (
          <span className="cluster" style={{ gap: 6 }}>
            <Button
              size="sm"
              href={list.page > 1 ? inboxHref(query, { page: list.page - 1 }) : undefined}
              disabled={list.page <= 1}
              disabledReason="These are the newest messages"
            >
              Newer
            </Button>
            <Button
              size="sm"
              href={list.page < list.pageCount ? inboxHref(query, { page: list.page + 1 }) : undefined}
              disabled={list.page >= list.pageCount}
              disabledReason="These are the oldest messages"
            >
              Older
            </Button>
          </span>
        ) : null}
      </footer>
    </section>
  );
}

function Tags({ facts }: { facts: MessageFacts }) {
  const tags = inboxTags(facts);
  if (tags.length === 0) return null;
  return (
    <span className="inb-tags">
      {tags.map((t) => (
        <span key={t.text} className={t.tone ? `inb-tag t-${t.tone}` : 'inb-tag'}>
          {t.link ? <Link2 size={11} strokeWidth={2.2} aria-hidden="true" /> : null}
          {t.text}
        </span>
      ))}
    </span>
  );
}

/** The phone list (design/screens/PhoneInbox): the channel, who, what, and what the crew did. */
export function PhoneInboxList({
  data,
  query,
  now,
  timeZone,
}: {
  data: InboxData;
  query: InboxQuery;
  now: Date;
  timeZone: string;
}) {
  const { list } = data;
  return (
    <>
      <h1 className="sr-only">Inbox</h1>
      {noMessagesYet(data, query) ? null : (
        <nav className="tabs full" aria-label="Filter messages">
          {PHONE_VIEWS.map((v) => {
            const on = v.key === query.view;
            return (
              <a
                key={v.key}
                href={inboxHref(query, { view: v.key })}
                className={on ? 'on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                {v.label}
              </a>
            );
          })}
        </nav>
      )}
      {list.rows.length === 0 ? (
        <section className="group" aria-label="Messages">
          {emptyFor(query.view)}
        </section>
      ) : (
        <section className="inb-plist" aria-label="Messages">
          {list.rows.map((r) => {
            const line = phoneLine(rowFacts(r));
            return (
              <a key={r.id} href={inboxHref(query, { id: r.id })} className="inb-msg">
                <span className="inb-ch" aria-hidden="true">
                  {r.channel === 'whatsapp' ? (
                    <MessageCircle size={16} strokeWidth={1.8} />
                  ) : (
                    <Mail size={16} strokeWidth={1.8} />
                  )}
                </span>
                <span className="inb-msg-main">
                  <span className="inb-row-top">
                    <span className="inb-msg-from">{sender(r)}</span>
                    <span className="meta num">
                      {r.channel === 'whatsapp' ? 'WhatsApp · ' : ''}
                      {rowTime(r.receivedAt, now, timeZone)}
                    </span>
                  </span>
                  <span className="inb-msg-text" dir="auto">
                    {rowText(r)}
                    {r.channel === 'email' && r.attachments > 0
                      ? ` · ${r.attachments} attachment${r.attachments === 1 ? '' : 's'}`
                      : ''}
                  </span>
                  <span className={`inb-did c-${line.tone}`}>
                    <i aria-hidden="true" />
                    {line.text}
                  </span>
                </span>
              </a>
            );
          })}
        </section>
      )}
      {list.page < list.pageCount ? (
        <Button href={inboxHref(query, { page: list.page + 1 })} block>
          Show older
        </Button>
      ) : null}
    </>
  );
}

function when(at: Date | null, now: Date, timeZone: string): string {
  if (!at) return '';
  const today = localDateString(at, timeZone) === localDateString(now, timeZone);
  return `${today ? 'today' : shortDate(at, timeZone)} ${clockTime(at, timeZone)}`;
}

function placement(f: MessageFacts): { text: string; tone: Tone } {
  if (f.shipmentRef) return { text: `Linked to ${f.shipmentRef}`, tone: 'ok' };
  if (f.status === 'new' && f.processingError) return { text: 'Waiting for AI', tone: 'muted' };
  if (f.status === 'new') return { text: 'Being read', tone: 'muted' };
  if (f.status === 'needs_review' || f.status === 'failed') return { text: 'Needs a person', tone: 'warn' };
  if (f.status === 'ignored') return { text: 'Ignored', tone: 'muted' };
  if (isUnlinked(f)) return { text: 'Unlinked', tone: 'warn' };
  if (f.work.quote) return { text: `Quote ${f.work.quote.number}`, tone: 'muted' };
  if (f.classification) return { text: CLASSIFICATION_LABEL[f.classification] ?? 'Read', tone: 'muted' };
  return { text: 'Not linked to a shipment', tone: 'muted' };
}

/** The open message: header with its place and actions, the email, its files, and what Marsa did. */
export function MessagePane({
  data,
  query,
  now,
  timeZone,
  refPrefix,
  tenders,
  actingAs,
  justLinked,
  evidence = [],
}: {
  data: MessageData;
  query: InboxQuery;
  now: Date;
  timeZone: string;
  refPrefix: string;
  /** Spreadsheets can start a tender (Full package, a role that works tenders). */
  tenders: boolean;
  /** The operator's name while they act for the tenant. */
  actingAs: string | null;
  justLinked: boolean;
  /** Rate memory's source link (M14): the quoted spans of one observation, highlighted in the text. */
  evidence?: string[];
}) {
  const { m, facts, work, shipment } = data;
  const title = messageTitle(m);
  const place = placement(facts);
  const did = whatMarsaDid(facts);
  const inReview =
    m.status === 'needs_review' ||
    m.status === 'failed' ||
    (m.status === 'new' && m.processingError !== null);
  const waiting = m.status === 'new' && m.processingError !== null;
  // A past email (M14) is read for rate memory only: nothing on its page sends it to the crew.
  const live = m.source === 'live';
  const askLink = live && (inReview || (isUnlinked(facts) && m.status !== 'ignored'));
  const candidates = data.candidates.map((c) => ({
    id: c.shipmentId,
    ref: c.ref,
    detail: [c.customer, [c.originName, c.destinationName].filter(Boolean).join(' → ')]
      .filter(Boolean)
      .join(' · '),
  }));
  const linkForm = {
    id: m.id,
    current: m.shipmentId,
    refPrefix,
    view: query.view,
    candidates,
  };
  // Evidence spans are marked in the plain text, so the text is shown even when the email has HTML.
  const html = evidence.length > 0 ? null : sanitizeEmailHtml(m.bodyHtmlSanitized);
  const forwarded = forwardedSenderNote(m);
  const from = m.fromName ? `${m.fromName} <${m.fromAddress ?? ''}>` : (m.fromAddress ?? 'unknown sender');
  const by = m.linkMethod === 'manual' ? 'by a person' : 'by Operations Coordinator';

  return (
    <article className="inb-read" aria-label={title}>
      <header className="inb-read-head">
        <div className="inb-read-title">
          <span className="cluster" style={{ gap: 8 }}>
            <Badge tone={place.tone}>{place.text}</Badge>
            {m.shipmentRef ? (
              <span className="meta">
                {by} · {when(m.receivedAt, now, timeZone)}
              </span>
            ) : null}
          </span>
          <h2 className="inb-subject" dir="auto">
            {title}
          </h2>
          <span className="meta inb-from-line">
            From {from}
            {m.organizationName && m.organizationName !== m.fromName ? ` · ${m.organizationName}` : ''}
            {m.to.length ? ` · to ${m.to.join(', ')}` : ''}
            {m.cc.length ? ` · cc ${m.cc.join(', ')}` : ''} · {when(m.receivedAt, now, timeZone)}
            {forwarded ? ` · ${forwarded}` : ''}
          </span>
        </div>
        <div className="cluster inb-read-actions">
          {live && (m.shipmentRef || !askLink) ? <RelinkButton {...linkForm} /> : null}
          {work.quote ? (
            <Button href={`/app/quotes/${work.quote.id}`} variant={m.shipmentRef ? 'secondary' : 'primary'}>
              Open {work.quote.number}
            </Button>
          ) : null}
          {work.invoice ? (
            <Button
              href={`/app/invoices/${work.invoice.id}`}
              variant={m.shipmentRef ? 'secondary' : 'primary'}
            >
              Open invoice
            </Button>
          ) : null}
          {m.shipmentRef ? (
            <Button href={`/app/shipments/${m.shipmentRef}`} variant="primary">
              Open {m.shipmentRef}
            </Button>
          ) : null}
        </div>
      </header>

      {m.source !== 'live' ? (
        <Notice
          tone="info"
          icon={<History size={15} strokeWidth={1.8} />}
          title="A past email, read for rate memory only"
        >
          {m.source === 'upload'
            ? 'Imported from a file of past emails: the sender is not verified.'
            : 'Read from the mailbox history.'}{' '}
          The crew does not act on it.
        </Notice>
      ) : null}
      {justLinked ? (
        <Notice tone="ok" icon={<Check size={15} strokeWidth={2} />} title="Linked.">
          The crew will remember this for {m.organizationName ?? 'this sender'}.
        </Notice>
      ) : null}

      <div className="inb-read-body">
        <div className="inb-read-main">
          <section className="panel inb-mail" aria-label="Email">
            {html ? (
              // Sanitised at ingestion and again here: a small formatting allowlist, no scripts or remote images.
              <div dir="auto" className="inb-mail-html" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              <p dir="auto" className="inb-mail-text">
                {markValues(m.bodyText ?? '', [...data.values, ...evidence]).map((p, i) =>
                  p.mark ? <mark key={i}>{p.text}</mark> : p.text,
                )}
                {!m.bodyText?.trim() ? <span className="meta">The email has no text.</span> : null}
              </p>
            )}
          </section>
          {m.ingestNotes.length > 0 ? (
            <Notice tone="warn" icon={<TriangleAlert size={15} strokeWidth={1.8} />} title="Not stored">
              {m.ingestNotes.join(' ')}
            </Notice>
          ) : null}
          {m.attachments.length > 0 ? (
            <section className="stack" style={{ gap: 8 }} aria-label="Attachments">
              <span className="meta">
                {m.attachments.length === 1 ? 'Attachment' : `${m.attachments.length} attachments`}
              </span>
              {m.attachments.map((a) => {
                const read = data.readByFile.get(a.id);
                const kind = a.filename.split('.').at(-1)?.toUpperCase() ?? 'File';
                return (
                  <div key={a.id} className="inb-att">
                    <span className="inb-att-ico" aria-hidden="true">
                      <FileText size={15} strokeWidth={1.8} />
                    </span>
                    <span className="inb-att-main">
                      <span className="inb-att-name">{a.filename}</span>
                      <span className="meta">
                        {kind} · {formatNumber(Math.max(1, Math.round(a.sizeBytes / 1024)))} KB
                        {read ? ` · read as ${read} by the Documentation Officer` : ''}
                      </span>
                    </span>
                    {/* A spreadsheet may be a customer's tender (02 §3.12): one click prices it. */}
                    {live && tenders && /\.xlsx$/i.test(a.filename) ? (
                      <StartTenderButton messageId={m.id} fileId={a.id} actingAs={actingAs} />
                    ) : null}
                    <a href={`/api/files/${a.id}`} className="lnk">
                      View<span className="sr-only"> {a.filename}</span>
                    </a>
                  </div>
                );
              })}
            </section>
          ) : null}
        </div>

        <aside className="inb-read-aside" aria-label="About this message">
          {askLink ? (
            <section className="panel inb-place" aria-label="Which shipment">
              <h3 className="inb-h">Which shipment is this about?</h3>
              <span className="meta">Your choice teaches the crew for this sender.</span>
              <LinkEmailForm {...linkForm} />
              {inReview ? (
                <div className="cluster" style={{ gap: 8 }}>
                  <DismissEmailButton id={m.id} view={query.view} />
                  {waiting ? <RetryEmailButton id={m.id} /> : null}
                </div>
              ) : null}
              {waiting ? <p className="meta">{m.processingError}</p> : null}
              {actingAs ? <p className="meta">You are sorting this email as {actingAs}.</p> : null}
            </section>
          ) : null}
          {/* What the message says, then what the crew did with it: a summary is not an action. */}
          {m.summary ? (
            <section className="inb-side">
              <h3 className="inb-h">In short</h3>
              <p className="inb-summary" dir="auto">
                {m.summary}
              </p>
            </section>
          ) : null}
          {did.length > 0 ? (
            <section className="inb-side">
              <h3 className="inb-h">What Marsa did</h3>
              <ol className="inb-did-list">
                {did.map((d) => (
                  <li key={d}>
                    <Check size={14} strokeWidth={2.4} aria-hidden="true" className="c-ok" />
                    {d}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {data.fields.length > 0 ? (
            <section className="inb-side">
              <h3 className="inb-h">Read from the document</h3>
              <dl className="facts text">
                {data.fields.map((f) => (
                  <div key={`${f.label}-${f.value}`}>
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
              {!html && markValues(m.bodyText ?? '', data.values).some((p) => p.mark) ? (
                <span className="meta">Highlighted words in the email are where each value came from.</span>
              ) : null}
            </section>
          ) : null}
          {m.shipmentRef ? (
            <section className="inb-side inb-ship">
              <h3 className="inb-h">
                <a href={`/app/shipments/${m.shipmentRef}`}>{m.shipmentRef}</a>
              </h3>
              {shipment ? (
                <>
                  <span className="inb-ship-line">
                    {[
                      [shipment.originName, shipment.destinationName].filter(Boolean).join(' → '),
                      shipment.customerName,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className={`inb-ship-line c-${shipment.state.tone}`}>{shipment.state.label}</span>
                </>
              ) : (
                <span className="meta">Closed or cancelled.</span>
              )}
            </section>
          ) : null}
        </aside>
      </div>
    </article>
  );
}

/** The desktop page: the header with the views, then the list beside the open message. */
export function InboxDesktop({
  data,
  query,
  message,
  now,
  timeZone,
  children,
}: {
  data: InboxData;
  query: InboxQuery;
  message: MessageData | null;
  now: Date;
  timeZone: string;
  /** The open message's pane. */
  children: ReactNode;
}) {
  return (
    <>
      <header className="inb-head">
        <div className="list-title">
          <h1 className="h1 sm">Inbox</h1>
          <span className="meta num">{inboxSummary(data.counts)}</span>
        </div>
        {noMessagesYet(data, query) ? null : <InboxTabs query={query} counts={data.counts} />}
      </header>
      <div className="inb-split">
        <InboxList
          data={data}
          query={query}
          selectedId={message?.m.id ?? null}
          now={now}
          timeZone={timeZone}
        />
        {children}
      </div>
    </>
  );
}
