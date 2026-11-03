import { CREW } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { agoLabel, shortDate } from '@marsa/core/metrics';
import type { DocType } from '@marsa/core/enums';
import { displayOrganizationName } from '@marsa/core/names';
import { seesFinancials } from '@marsa/core/roles';
import {
  documentTitle,
  equipmentLabel,
  grossMarginPercent,
  formatContainerNumber,
  modeLabel,
  routeLabel,
  type JourneyStep,
  type RequirementLine,
} from '@marsa/core/shipments';
import { costControlRepo, documentsRepo, shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import { tmsDeepLink } from '@marsa/integrations';
import {
  Badge,
  Breadcrumbs,
  Button,
  EmptyState,
  IconButton,
  ProgressSteps,
  Section,
  StatusDot,
  Timeline,
  TOP_ICON_PROPS,
} from '@marsa/ui';
import {
  Check,
  Clock,
  ExternalLink,
  FileText,
  Minus,
  NotebookPen,
  Send,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { approvalHref } from '../../_components/approval-href';
import { shellData } from '../../_shell/data';
import { QuickApprove } from '../../approvals/_components/quick-approve';
import { AppScreen } from '../../_shell/screen';
import { CheckMoneyButton } from './money-check';
import { HistorySection } from '../../_components/history';
import { activityPageNumber, shipmentActivity } from './activity/activity-view';
import { ShipmentMoreMenu } from './more-menu';
import { NoteForm } from './note-form';
import { FreeTimeRows, MilestoneTimeline } from './tracking';

export const metadata: Metadata = { title: 'Shipment' };

// One shipment (02 §2.6, design/screens/ShipmentDetail, PhoneShipmentDetail): the next step first (the
// drafted chase and what it says), the journey, then documents, emails, parties, money and activity.

/** The text of an approval's (first) message draft, and who it goes to. */
const draftOf = (a: { payload: Record<string, unknown>; title: string }) => {
  const message = a.payload.message as { body?: unknown; to?: unknown } | undefined;
  const to = Array.isArray(message?.to)
    ? (message.to as Array<{ name?: string; email?: string }>)[0]
    : undefined;
  return {
    body: typeof message?.body === 'string' ? message.body : a.title,
    to: to?.name ?? to?.email ?? null,
  };
};

const LINE_STATUS: Record<RequirementLine['state'], { tone: 'ok' | 'crit' | 'wait'; icon: ReactNode }> = {
  checked: { tone: 'ok', icon: <Check size={12} strokeWidth={2.6} aria-hidden="true" /> },
  received: { tone: 'ok', icon: <FileText size={12} strokeWidth={2.2} aria-hidden="true" /> },
  missing: { tone: 'crit', icon: <X size={12} strokeWidth={2.6} aria-hidden="true" /> },
  pending: { tone: 'wait', icon: <Clock size={12} strokeWidth={2.2} aria-hidden="true" /> },
  waived: { tone: 'wait', icon: <Minus size={12} strokeWidth={2.4} aria-hidden="true" /> },
};

const tabState = (on: boolean) => (on ? { className: 'on', 'aria-current': 'page' as const } : {});

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const DOC_NAMES: Record<string, string> = {
  booking_confirmation: 'Booking confirmation',
  other: 'Supporting document',
};

/** The design's step caption, red when a missing document holds the step up. */
const stepMeta = (s: JourneyStep) =>
  s.detail ? <span className={s.blocked ? 'c-crit' : undefined}>{s.detail}</span> : undefined;

/**
 * The desktop tabs, all under the shipment's own header (DECISIONS UI15): Overview is the summary (what needs
 * attention, the latest emails), Documents and Emails their full lists, Activity every event and notes.
 */
const TABS = ['overview', 'documents', 'emails', 'activity'] as const;
type Tab = (typeof TABS)[number];
const parseTab = (value: unknown): Tab => TABS.find((t) => t === value) ?? 'overview';

export default async function ShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ ref: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ref = decodeURIComponent((await params).ref);
  const query = await searchParams;
  const tab = parseTab(query.tab);
  const { scope, tenant, rules, user, now } = await shellData();
  const tz = tenant.timezone;
  const detail = await shipmentViewsRepo.detail(scope, ref, {
    now,
    timeZone: tz,
    emailLimit: tab === 'emails' ? 100 : 3,
  });
  if (!detail) notFound();
  const [connections, checkRows, moneyReview] = await Promise.all([
    tenantsRepo.listConnections(scope),
    documentsRepo.crossCheckRows(scope, detail.shipment.id),
    costControlRepo.shipmentMoney(scope, detail.shipment.id),
  ]);

  const {
    shipment,
    row,
    parties,
    requirements,
    otherDocuments,
    emails,
    pendingApprovals,
    financials,
    events,
  } = detail;
  const route = routeLabel(shipment.originName, shipment.destinationName);
  const equipment = equipmentLabel(shipment.containers);
  const containers = shipment.containers.map((c) => formatContainerNumber(c.number ?? '')).filter(Boolean);
  const chase = pendingApprovals.find((a) => a.kind === 'send_chase');
  const drafts = pendingApprovals.filter((a) => a.kind.startsWith('send_'));
  const chaseTo =
    chase && typeof chase.evidence.recipientOrganization === 'string'
      ? displayOrganizationName(chase.evidence.recipientOrganization)
      : null;
  const tms = connections.find((c) => c.kind === 'tms_mock' || c.kind === 'tms_export');
  const seesMoney = seesFinancials(user, rules.display.showFinancialsToOperations);
  const showMoney = seesMoney && financials !== null;
  // The Cost Controller can be asked to look once the shipment is delivered (02 §3.10 trigger).
  const canCheckMoney = seesMoney && (shipment.stage === 'delivered' || shipment.stage === 'closed');
  // Each open finding, with the approval that bills it when there is one.
  const moneyFindings = seesMoney
    ? moneyReview.findings.map((f) => {
        const details = (f.details ?? {}) as Record<string, unknown>;
        const billing = pendingApprovals.find(
          (a) => a.kind === 'bill_unbilled_cost' && a.payload.chargeCode === details.chargeCode,
        );
        const currency = String(details.currency ?? tenant.currency);
        const text =
          f.kind === 'unbilled_cost' && typeof details.amountMinor === 'number'
            ? `${String(details.description ?? 'A cost')}: ${formatMoney(details.amountMinor, currency)} never billed`
            : f.kind === 'invoice_vs_expected_cost' && typeof details.differenceMinor === 'number'
              ? `${String(details.chargeCode)}: ${formatMoney(details.differenceMinor, currency)} above the quoted cost`
              : f.message;
        return { id: f.id, text, href: billing ? approvalHref(billing) : null };
      })
    : [];
  const required = row.documents.required;
  // The Documentation Officer's cross-check of these documents (02 §2.7), when there is one.
  const compared = checkRows.filter((c) => c.field !== 'shipment_reference');
  const crossCheck =
    compared.length > 0
      ? {
          href: `/app/checks/${(checkRows.find((c) => c.status === 'open' && c.result === 'fail') ?? checkRows[0])!.id}`,
          matches: compared.filter((c) => (c.details.currentResult ?? c.result) === 'pass').length,
          fields: compared.length,
          open: checkRows.filter((c) => c.status === 'open' && c.result === 'fail').length,
        }
      : null;
  const money = (minor: number) => formatMoney(minor, financials?.currency ?? tenant.currency);
  const marginPercent = financials
    ? grossMarginPercent(financials.billedTotalMinor, financials.costTotalMinor)
    : null;

  // "Open in {TMS}" when the shipment is in the TMS and the connection has a link template; a configured
  // but disconnected TMS shows the reason instead (09 §1.5: "CargoWise not connected").
  const tmsDisconnected = tms !== undefined && tms.status !== 'connected';
  const tmsLink = tms && !tmsDisconnected ? tmsDeepLink(tms.config, shipment.tmsRef) : null;

  const docRef = encodeURIComponent(shipment.ref);
  const statusWord = row.state.urgency !== null ? row.state.needs : row.state.label;
  const mode = modeLabel(shipment.mode, shipment.containers, shipment.packageType, 'compact');
  const draft = chase ? draftOf(chase) : null;
  const missingDoc =
    chase && typeof chase.evidence.docType === 'string'
      ? documentTitle(chase.evidence.docType as DocType, null, 'documents').toLowerCase()
      : null;
  const nextTitle = chase
    ? `Get the ${missingDoc ?? 'missing documents'} from ${chaseTo ?? 'the shipper'}`
    : null;
  const nextWhy = chase
    ? [
        row.keyDate.at ? `${row.keyDate.label}.` : null,
        `${CREW[chase.crewRoleKey].title} drafted a chase${chaseTo ? ` to ${chaseTo}` : ''} ${agoLabel(chase.createdAt, now)}.`,
      ]
        .filter(Boolean)
        .join(' ')
    : null;

  const tmsAction = tms ? (
    tmsDisconnected ? (
      <Button variant="ghost" disabled disabledReason={`${tms.displayName} not connected`}>
        <ExternalLink size={15} strokeWidth={1.8} aria-hidden />
        Open in {tms.displayName}
      </Button>
    ) : tmsLink ? (
      <Button variant="ghost" href={tmsLink} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={15} strokeWidth={1.8} aria-hidden />
        Open in {tms.displayName}
      </Button>
    ) : null
  ) : null;
  const moreMenu = <ShipmentMoreMenu activityHref={`/app/shipments/${docRef}?tab=activity`} />;
  // The Activity tab: the same events and notes as the phone's activity screen.
  const activityPage = activityPageNumber(query.page);
  const activity =
    tab === 'activity'
      ? await shipmentActivity({
          scope,
          shipmentId: shipment.id,
          timeZone: tz,
          page: activityPage,
          pageHref: (p) => `/app/shipments/${docRef}?tab=activity&page=${p}`,
        })
      : null;

  // What is missing comes first; the rest keep their order (design/screens/ShipmentDetail).
  const ordered = [...requirements].sort(
    (a, b) => Number(b.line.state === 'missing') - Number(a.line.state === 'missing'),
  );
  const docRows = ordered.map((r) => {
    const st = LINE_STATUS[r.line.state];
    return {
      id: r.id,
      name: documentTitle(r.docType, r.isDraft, r.label),
      state: r.line.state,
      text: r.status === 'waived' ? 'Not needed' : r.line.text,
      // The phone's short form: what was checked ("Matches booking"), else the state's first words.
      short:
        r.status === 'waived'
          ? 'Not needed'
          : r.line.state === 'missing'
            ? 'Missing'
            : r.line.state === 'checked'
              ? capitalize(r.line.text.split(' · ').slice(1).join(' · ') || r.line.text)
              : (r.line.text.split(' · ')[0] ?? r.line.text),
      st,
      href: `/app/shipments/${docRef}/documents/${r.id}`,
    };
  });
  const attentionDocs = docRows.filter((d) => d.state === 'missing' || d.state === 'received');
  const docRow = (d: (typeof docRows)[number], phone = false) => (
    <a key={d.id} href={d.href} className="doc">
      <span className={`s s-${d.st.tone}`} aria-hidden="true">
        {d.st.icon}
      </span>
      <span className={d.state === 'pending' || d.state === 'waived' ? 'doc-name wait' : 'doc-name'}>
        {d.name}
      </span>
      <span className={d.state === 'missing' ? 'doc-state c-crit' : 'doc-state meta'}>
        {phone ? d.short : d.text}
      </span>
    </a>
  );
  const otherRows = otherDocuments.map((d) => (
    <a key={d.id} href={`/app/shipments/${docRef}/documents/${d.id}`} className="doc">
      <span className="s s-ok" aria-hidden="true">
        <Check size={12} strokeWidth={2.6} />
      </span>
      <span className="doc-name">{DOC_NAMES[d.docType] ?? d.docType.replace(/_/g, ' ')}</span>
      <span className="doc-state meta">
        {d.fromName ? `From ${d.fromName}` : 'Received'} · {shortDate(d.receivedAt, tz)}
      </span>
    </a>
  ));
  const crossCheckLine = crossCheck ? (
    <a href={crossCheck.href} className="crosscheck">
      Document cross-check: {crossCheck.matches} of {crossCheck.fields} fields match
      {crossCheck.open > 0 ? (
        <StatusDot tone="warn">
          {crossCheck.open} mismatch{crossCheck.open === 1 ? '' : 'es'}
        </StatusDot>
      ) : null}
    </a>
  ) : null;

  const emailRows = [
    ...drafts.map((a) => (
      <a key={a.id} href={approvalHref(a)} className="doc">
        <span className="doc-main">
          <span className="doc-name">
            {typeof a.evidence.docType === 'string'
              ? `Draft: chase for ${documentTitle(a.evidence.docType as DocType, null, 'documents').toLowerCase()}`
              : `Draft: ${a.title}`}
          </span>
          <span className="meta">
            {CREW[a.crewRoleKey].title} · waiting for your approval
            {typeof a.evidence.recipientOrganization === 'string'
              ? ` · to ${a.evidence.recipientOrganization}`
              : ''}
          </span>
        </span>
        <StatusDot tone="info">Draft</StatusDot>
      </a>
    )),
    ...emails.latest.map((m) => (
      <a key={m.id} href={`/app/inbox/${m.id}`} className="doc">
        <span className="doc-main">
          <span className="doc-name">{m.subject ?? m.summary ?? 'Email'}</span>
          <span className="meta">
            {[
              m.fromName ? `From ${m.fromName}` : null,
              m.attachments > 0
                ? `${m.attachments} ${m.attachments === 1 ? 'attachment' : 'attachments'}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="meta num">{m.receivedAt ? shortDate(m.receivedAt, tz) : ''}</span>
      </a>
    )),
  ];

  const partiesList = [
    ['Shipper', parties.shipper],
    ['Consignee', parties.consignee],
    ['Carrier', parties.carrier],
    ['Origin partner', parties.partner],
  ].filter((p): p is [string, string] => Boolean(p[1]));

  const findingsList =
    moneyFindings.length > 0 ? (
      <ul aria-label="Money findings" className="chk-list">
        {moneyFindings.map((f) => (
          <li key={f.id} className="chk warn">
            <TriangleAlert size={15} strokeWidth={1.8} aria-hidden />
            <span>
              {f.text}
              {f.href ? (
                <>
                  {' · '}
                  <a className="lnk" href={f.href}>
                    Review billing
                  </a>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    ) : null;

  const moneyBlock = showMoney ? (
    <Section title="Money" className="sd-rail">
      <dl className="kv num">
        <div className="kv-row">
          <dt>Billed to customer</dt>
          <dd>{money(financials!.billedTotalMinor)}</dd>
        </div>
        <div className="kv-row">
          <dt>Costs so far</dt>
          <dd>{money(financials!.costTotalMinor)}</dd>
        </div>
        <div className="kv-row">
          <dt className="kv-strong">Margin</dt>
          <dd className={financials!.marginMinor >= 0 ? 'c-ok' : 'c-crit'}>
            {money(financials!.marginMinor)}
            {marginPercent !== null ? ` · ${marginPercent.toFixed(1)}%` : ''}
          </dd>
        </div>
      </dl>
      {findingsList}
      {canCheckMoney ? <CheckMoneyButton shipmentRef={shipment.ref} /> : null}
    </Section>
  ) : canCheckMoney ? (
    <Section title="Money" className="sd-rail">
      <p className="meta" style={{ margin: 0 }}>
        The Cost Controller has not checked this shipment yet.
      </p>
      <CheckMoneyButton shipmentRef={shipment.ref} />
    </Section>
  ) : null;

  const activityItems = events.slice(0, 5).map((e, i) => ({
    id: e.id,
    title: e.title,
    meta: `${shortDate(e.occurredAt, tz)}${e.actorRoleKey ? ` · ${CREW[e.actorRoleKey].title}` : ''}`,
    // The latest in accent, the rest quiet (the design's activity column).
    state: i === 0 ? ('now' as const) : undefined,
  }));

  const ids = (
    <>
      {shipment.mblNo ? (
        <span>
          <span className="c-muted">B/L</span> <span className="mono">{shipment.mblNo}</span>
        </span>
      ) : null}
      {shipment.awbNo ? (
        <span>
          <span className="c-muted">AWB</span> <span className="mono">{shipment.awbNo}</span>
        </span>
      ) : null}
      {containers.length > 0 ? (
        <span>
          <span className="c-muted">{containers.length === 1 ? 'Container' : 'Containers'}</span>{' '}
          <span className="mono">{containers.join(', ')}</span>
        </span>
      ) : null}
    </>
  );

  const nextStep = chase ? (
    <section className="panel next-step" aria-label="Next step">
      <div className="next-main">
        <span className="next-label">
          <TriangleAlert size={14} strokeWidth={1.9} aria-hidden />
          Next step
        </span>
        <h2 className="next-title">{nextTitle}</h2>
        <p className="next-why">{nextWhy}</p>
        <div className="cluster" style={{ gap: 8, marginTop: 4 }}>
          {user.operator ? (
            <Button variant="primary" href={approvalHref(chase)}>
              <Send size={15} strokeWidth={1.8} aria-hidden />
              Review and send chase
            </Button>
          ) : (
            <QuickApprove
              id={chase.id}
              label="Approve & send chase"
              icon={<Send size={15} strokeWidth={1.8} aria-hidden />}
              next={`/app/shipments/${shipment.ref}`}
            />
          )}
          <Button href={approvalHref(chase)}>Edit</Button>
        </div>
      </div>
      <div className="next-draft">
        <span className="meta">To {[draft?.to, chaseTo].filter(Boolean).join(' · ') || 'the shipper'}</span>
        <div className="next-letter">
          {draft!.body.split(/\n\s*\n/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </div>
    </section>
  ) : null;

  const desktop = (
    <>
      <header className="sd-head">
        <Breadcrumbs items={[{ label: 'Shipments', href: '/app/shipments' }, { label: shipment.ref }]} />
        <div className="sd-head-row">
          <div className="sd-head-text">
            <div className="page-head-title">
              <h1 className="h1 sd-title">{route}</h1>
              <Badge tone={row.state.tone}>{statusWord}</Badge>
            </div>
            <div className="sd-ids">
              {parties.customer ? <span>{displayOrganizationName(parties.customer)}</span> : null}
              <span className="c-muted">{[mode, equipment].filter(Boolean).join(' · ')}</span>
              {ids}
            </div>
          </div>
          <div className="cluster" style={{ gap: 8 }}>
            {tmsAction}
            {moreMenu}
          </div>
        </div>
      </header>
      {nextStep}
      <ProgressSteps
        label="Progress"
        steps={detail.journey.map((s) => ({
          key: s.key,
          label: s.label,
          meta: stepMeta(s),
          state: s.state === 'current' ? 'now' : s.state === 'done' ? 'done' : 'todo',
        }))}
      />
      <nav className="tabs" aria-label="Shipment sections">
        <a href={`/app/shipments/${docRef}`} {...tabState(tab === 'overview')}>
          Overview
        </a>
        <a href={`/app/shipments/${docRef}?tab=documents`} {...tabState(tab === 'documents')}>
          Documents{' '}
          <span className="num">
            {row.documents.received} / {required}
          </span>
        </a>
        <a href={`/app/shipments/${docRef}?tab=emails`} {...tabState(tab === 'emails')}>
          Emails <span className="num">{emails.count}</span>
        </a>
        <a href={`/app/shipments/${docRef}?tab=activity`} {...tabState(tab === 'activity')}>
          Activity
        </a>
      </nav>
      <div className="sd-cols">
        <div className="sd-main">
          {activity ? (
            <section className="stack" aria-label="Timeline" style={{ gap: 16 }}>
              <NoteForm shipmentRef={shipment.ref} />
              {activity.timeline}
              {activity.paging}
            </section>
          ) : null}
          {tab === 'overview' || tab === 'documents' ? (
            <section className="sec" id="documents" aria-label="Documents">
              <div className="sec-head">
                <div>
                  <h2 className="h2">Documents</h2>
                  <span className="meta num">
                    {row.documents.received} of {required} received
                  </span>
                </div>
                <span className="meta">Checked by Documentation Officer</span>
              </div>
              {crossCheckLine}
              {requirements.length === 0 && otherRows.length === 0 ? (
                <div className="panel">
                  <EmptyState title="No documents yet">
                    Documents appear here as the emails bring them.
                  </EmptyState>
                </div>
              ) : (
                <div className="panel">
                  {tab === 'documents' ? (
                    <>
                      {docRows.map((d) => docRow(d))}
                      {otherRows}
                    </>
                  ) : (
                    // The overview: only what needs attention; the full list is the Documents tab.
                    <>
                      {attentionDocs.map((d) => docRow(d))}
                      {attentionDocs.length === 0 ? (
                        <p className="doc doc-note meta">
                          Nothing needs attention: every document due is in.
                        </p>
                      ) : null}
                      <a href={`/app/shipments/${docRef}?tab=documents`} className="doc doc-more">
                        See all {docRows.length + otherRows.length} documents →
                      </a>
                    </>
                  )}
                </div>
              )}
            </section>
          ) : null}
          {tab === 'overview' || tab === 'emails' ? (
            <section className="sec" id="emails" aria-label="Linked emails">
              <div className="sec-head">
                <div>
                  <h2 className="h2">{tab === 'emails' ? 'Emails' : 'Latest emails'}</h2>
                  <span className="meta num">{emails.count} linked</span>
                </div>
              </div>
              {emailRows.length === 0 ? (
                <div className="panel">
                  <EmptyState title="No emails yet">
                    The Operations Coordinator links them as they arrive.
                  </EmptyState>
                </div>
              ) : (
                <div className="panel">
                  {emailRows}
                  {tab === 'overview' && emails.count > 0 ? (
                    <a href={`/app/shipments/${docRef}?tab=emails`} className="doc doc-more">
                      See all {emails.count} emails →
                    </a>
                  ) : null}
                </div>
              )}
            </section>
          ) : null}
        </div>
        <aside className="sd-aside" aria-label="Parties, money and activity">
          {activity ? (
            <HistorySection
              scope={scope}
              subjectType="shipment"
              subjectIds={[shipment.id]}
              timeZone={tz}
              variant="desktop"
            />
          ) : null}
          {partiesList.length > 0 ? (
            <Section title="Parties">
              <dl className="kv">
                {partiesList.map(([label, name]) => (
                  <div key={label} className="kv-row">
                    <dt>{label}</dt>
                    <dd>{name}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          ) : null}
          <FreeTimeRows clocks={detail.clocks} />
          <MilestoneTimeline milestones={detail.milestones} now={now} tz={tz} />
          {moneyBlock}
          {activity ? null : (
            <Section
              title="Activity"
              className="sd-rail"
              action={
                <a className="lnk" href={`/app/shipments/${docRef}?tab=activity`}>
                  See all · add a note
                </a>
              }
            >
              {activityItems.length === 0 ? (
                <p className="meta" style={{ margin: 0 }}>
                  No activity yet.
                </p>
              ) : (
                <Timeline label="Shipment timeline" items={activityItems} />
              )}
            </Section>
          )}
        </aside>
      </div>
    </>
  );

  const current = detail.journey.find((s) => s.state === 'current');
  const firstDocs = docRows.slice(0, 3);
  const restDocs = docRows.slice(3);
  const mobileBody = (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <h1 className="ap-title-m">{route}</h1>
        <div className="cluster" style={{ gap: 8 }}>
          <Badge tone={row.state.tone} className="lg">
            {statusWord}
          </Badge>
          <span className="meta">{[mode, equipment].filter(Boolean).join(' · ')}</span>
        </div>
        {containers.length > 0 || shipment.mblNo || shipment.awbNo ? (
          <span className="meta sd-ids-m">{ids}</span>
        ) : null}
      </div>
      {chase ? (
        <section className="group next-m" aria-label="Next step">
          <div className="next-main">
            <span className="next-label">
              <TriangleAlert size={14} strokeWidth={1.9} aria-hidden />
              Next step
            </span>
            <span className="next-title">{nextTitle}</span>
            <span className="next-why">{nextWhy}</span>
          </div>
          <div className="next-draft">
            <span className="meta">
              To {[draft?.to, chaseTo].filter(Boolean).join(' · ') || 'the shipper'}
            </span>
            <span className="clamp-3">{draft!.body}</span>
          </div>
        </section>
      ) : null}
      <section className="stack" style={{ gap: 8 }} aria-label="Progress">
        <div className="steps-m" aria-hidden="true">
          {detail.journey.map((s) => (
            <i
              key={s.key}
              className={s.state === 'current' ? 'now' : s.state === 'done' ? 'done' : undefined}
            />
          ))}
        </div>
        <div className="steps-m-text">
          <span>
            {current ? [current.label, current.shortDetail].filter(Boolean).join(' · ') : statusWord}
          </span>
          <span className="meta">{row.keyDate.label}</span>
        </div>
      </section>
      <Section
        title="Documents"
        action={
          <span className="meta num">
            {row.documents.received} of {required} received
          </span>
        }
      >
        {crossCheckLine}
        <div className="group">
          {firstDocs.map((d) => docRow(d, true))}
          {restDocs.length + otherRows.length > 0 ? (
            <details className="fold sd-more">
              <summary>
                <span className="fold-main">
                  <span className="sd-more-text">
                    {restDocs.length + otherRows.length} more{' '}
                    {restDocs.length + otherRows.length === 1 ? 'document' : 'documents'}
                  </span>
                </span>
              </summary>
              {restDocs.map((d) => docRow(d, true))}
              {otherRows}
            </details>
          ) : null}
        </div>
      </Section>
      <FreeTimeRows clocks={detail.clocks} />
      <MilestoneTimeline milestones={detail.milestones} now={now} tz={tz} />
      {partiesList.length > 0 ? (
        <Section title="Parties">
          <div className="group pad-m">
            <dl className="kv">
              {partiesList.map(([label, name]) => (
                <div key={label} className="kv-row">
                  <dt>{label}</dt>
                  <dd>{name}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Section>
      ) : null}
      {moneyBlock ? <div className="group pad-m">{moneyBlock}</div> : null}
      {emailRows.length > 0 ? (
        <Section title="Latest emails" action={<span className="meta num">{emails.count} linked</span>}>
          <div className="group">{emailRows}</div>
        </Section>
      ) : null}
      <Section
        title="Activity"
        action={
          <a href={`/app/shipments/${docRef}/activity`} className="lnk">
            See all
          </a>
        }
      >
        <div className="group pad-m">
          {activityItems.length === 0 ? (
            <p className="meta" style={{ margin: 0 }}>
              No activity yet.
            </p>
          ) : (
            <Timeline label="Shipment timeline" items={activityItems} />
          )}
        </div>
      </Section>
    </>
  );

  return (
    <AppScreen
      active="shipments"
      mainClassName="sd"
      desktop={desktop}
      mobile={{
        title: shipment.ref,
        subtitle: parties.customer ? displayOrganizationName(parties.customer) : undefined,
        back: { href: '/app/shipments', label: 'Back to shipments' },
        actions: (
          <IconButton
            touch
            href={`/app/shipments/${docRef}/activity`}
            label="Activity and notes"
            icon={<NotebookPen {...TOP_ICON_PROPS} />}
          />
        ),
        body: mobileBody,
        actionBar: chase ? (
          <>
            <Button href={approvalHref(chase)} className="bar-side">
              Edit chase
            </Button>
            {user.operator ? null : (
              <QuickApprove
                id={chase.id}
                label="Approve & send chase"
                next={`/app/shipments/${shipment.ref}`}
                className="bar-main"
              />
            )}
          </>
        ) : undefined,
      }}
    />
  );
}
