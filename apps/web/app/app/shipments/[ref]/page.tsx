import { CREW } from '@marsa/core/crew';
import { formatMoney } from '@marsa/core/format';
import { agoLabel, shortDate } from '@marsa/core/metrics';
import type { DocType } from '@marsa/core/enums';
import { displayOrganizationName } from '@marsa/core/names';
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
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Chip,
  CrewIcon,
  Divider,
  EmptyState,
  IconTile,
  KeyValue,
  ListRow,
  MobileCard,
  MobileSection,
  Progress,
  Timeline,
} from '@marsa/ui/legacy';
import { Check, CircleAlert, Clock, FileText, Minus } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { approvalHref } from '../../_components/approvals';
import { shellData } from '../../_shell/data';
import { QuickApprove } from '../../approvals/_components/quick-approve';
import { AppScreen } from '../../_shell/screen';
import { CheckMoneyButton } from './money-check';

export const metadata: Metadata = { title: 'Shipment' };

/** The text of an approval's (first) message draft. */
const draftBody = (a: { payload: Record<string, unknown>; title: string }) => {
  const message = a.payload.message as { body?: unknown } | undefined;
  return typeof message?.body === 'string' ? message.body : a.title;
};

const LINE_TILE: Record<
  RequirementLine['state'],
  { tone: 'ok' | 'crit' | 'muted' | 'info'; icon: ReactNode }
> = {
  checked: { tone: 'ok', icon: <Check size={18} strokeWidth={2} aria-hidden="true" /> },
  received: { tone: 'info', icon: <FileText size={18} strokeWidth={1.8} aria-hidden="true" /> },
  missing: { tone: 'crit', icon: <CircleAlert size={18} strokeWidth={1.8} aria-hidden="true" /> },
  pending: { tone: 'muted', icon: <Clock size={18} strokeWidth={1.8} aria-hidden="true" /> },
  waived: { tone: 'muted', icon: <Minus size={18} strokeWidth={1.8} aria-hidden="true" /> },
};

const DOC_NAMES: Record<string, string> = {
  booking_confirmation: 'Booking confirmation',
  other: 'Supporting document',
};

function JourneyTracker({ steps }: { steps: JourneyStep[] }) {
  return (
    <ol
      aria-label="Journey"
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`,
        gap: 0,
        alignItems: 'start',
        margin: 0,
        padding: 0,
        listStyle: 'none',
      }}
    >
      {steps.map((step, i) => (
        <li
          key={step.key}
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <span
              className={`m-tl-dot${step.state === 'done' ? ' is-done' : step.state === 'current' ? ' is-now' : ''}`}
              aria-hidden="true"
            />
            {i < steps.length - 1 ? (
              <span
                aria-hidden="true"
                style={{
                  flex: 1,
                  height: 2,
                  background: step.state === 'done' ? 'var(--accent)' : 'var(--line-2)',
                }}
              />
            ) : null}
          </div>
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              color: step.state === 'current' ? 'var(--accent-text)' : undefined,
            }}
          >
            {step.label}
          </span>
          {step.detail ? (
            <span style={{ fontSize: 12, color: step.blocked ? 'var(--crit)' : 'var(--faint)' }}>
              {step.detail}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Line({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: strong ? 14 : 13.5 }}>
      <span style={strong ? { fontWeight: 700 } : { color: 'var(--muted)' }}>{label}</span>
      <span style={{ fontWeight: strong ? 800 : 650, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

export default async function ShipmentPage({ params }: { params: Promise<{ ref: string }> }) {
  const ref = decodeURIComponent((await params).ref);
  const { scope, tenant, rules, user, now } = await shellData();
  const tz = tenant.timezone;
  const detail = await shipmentViewsRepo.detail(scope, ref, { now, timeZone: tz });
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
  const seesMoney =
    rules.display.showFinancialsToOperations || !(user.role === 'staff' && user.department === 'operations');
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
  const crossCheckLine = crossCheck ? (
    <a href={crossCheck.href} className="m-cluster" style={{ gap: 8, fontSize: 13.5 }}>
      Document cross-check: {crossCheck.matches} of {crossCheck.fields} fields match
      {crossCheck.open > 0 ? (
        <Chip tone="warn" dot>
          {crossCheck.open} mismatch{crossCheck.open === 1 ? '' : 'es'}
        </Chip>
      ) : null}
    </a>
  ) : null;
  const docsPercent = required > 0 ? Math.round((row.documents.received / required) * 100) : 0;
  const keyStep = row.keyDate;
  const transit = detail.journey.find((s) => s.key === 'transit');
  const money = (minor: number) => formatMoney(minor, financials?.currency ?? tenant.currency);
  const marginPercent = financials
    ? grossMarginPercent(financials.billedTotalMinor, financials.costTotalMinor)
    : null;

  const subline = [
    shipment.ref,
    parties.customer ? displayOrganizationName(parties.customer) : null,
    modeLabel(shipment.mode, shipment.containers, shipment.packageType, 'compact'),
    equipment,
  ].filter(Boolean);

  // "Open in {TMS}" when the shipment is in the TMS and the connection has a link template; a configured
  // but disconnected TMS shows the reason instead (09 §1.5: "CargoWise not connected").
  const tmsDisconnected = tms !== undefined && tms.status !== 'connected';
  const tmsLink = tms && !tmsDisconnected ? tmsDeepLink(tms.config, shipment.tmsRef) : null;
  const tmsButton = tmsDisconnected ? (
    <Button size="lg" disabled disabledReason={`${tms!.displayName} not connected`}>
      Open in {tms!.displayName}
    </Button>
  ) : tmsLink ? (
    <a className="m-btn m-btn--secondary m-btn--lg" href={tmsLink} target="_blank" rel="noopener noreferrer">
      Open in {tms!.displayName}
    </a>
  ) : null;

  const chip =
    row.state.urgency !== null ? (
      <Chip tone={row.state.tone} dot>
        {row.state.needs}
      </Chip>
    ) : (
      <Chip tone={row.state.tone} dot>
        {row.state.label}
      </Chip>
    );

  const documentRows = requirements.map((r) => {
    const tile = LINE_TILE[r.line.state];
    return (
      <ListRow
        key={r.id}
        style={r.line.state === 'missing' ? { borderColor: 'var(--crit-tint)' } : undefined}
        tile={<IconTile tone={tile.tone}>{tile.icon}</IconTile>}
        title={<span style={{ fontSize: 14 }}>{documentTitle(r.docType, r.isDraft, r.label)}</span>}
        desc={
          <span style={r.line.state === 'missing' ? { color: 'var(--crit)' } : undefined}>
            {r.status === 'waived' ? 'Not needed' : r.line.text}
          </span>
        }
        href={`/app/shipments/${encodeURIComponent(shipment.ref)}/documents/${r.id}`}
      />
    );
  });
  const otherRows = otherDocuments.map((d) => (
    <ListRow
      key={d.id}
      tile={
        <IconTile tone="ok">
          <Check size={18} strokeWidth={2} aria-hidden="true" />
        </IconTile>
      }
      title={<span style={{ fontSize: 14 }}>{DOC_NAMES[d.docType] ?? d.docType.replace(/_/g, ' ')}</span>}
      desc={`${d.fromName ? `From ${d.fromName}` : 'Received'} · ${shortDate(d.receivedAt, tz)}`}
      href={`/app/shipments/${encodeURIComponent(shipment.ref)}/documents/${d.id}`}
    />
  ));

  const emailItems = [
    ...drafts.map((a, i) => ({
      id: a.id,
      title:
        typeof a.evidence.docType === 'string'
          ? `Draft: chase for ${documentTitle(a.evidence.docType as DocType, null, 'documents').toLowerCase()}`
          : `Draft: ${a.title}`,
      meta: `${CREW[a.crewRoleKey].title} · waiting for your approval${
        typeof a.evidence.recipientOrganization === 'string'
          ? ` · to ${a.evidence.recipientOrganization}`
          : ''
      }`,
      state: i === 0 ? ('now' as const) : ('done' as const),
    })),
    ...emails.latest.map((m) => ({
      id: m.id,
      title: (
        <a href={`/app/inbox/${m.id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          {m.subject ?? m.summary ?? 'Email'}
        </a>
      ),
      meta: [
        m.fromName ? `From ${m.fromName}` : null,
        m.receivedAt ? shortDate(m.receivedAt, tz) : null,
        m.attachments > 0 ? `${m.attachments} ${m.attachments === 1 ? 'attachment' : 'attachments'}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      state: drafts.length === 0 && m === emails.latest[0] ? ('now' as const) : ('done' as const),
    })),
  ];

  const chaseCard = chase ? (
    <Card
      as="section"
      aria-label="Drafted chase"
      glow
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <IconTile tone="accent">
          <CrewIcon role={chase.crewRoleKey} />
        </IconTile>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span className="m-h3">{CREW[chase.crewRoleKey].title}</span>
          <span style={{ fontSize: 12, color: 'var(--text-2)' }}>
            drafted a chase · {agoLabel(chase.createdAt, now)}
          </span>
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7, whiteSpace: 'pre-line' }}>{draftBody(chase)}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {user.operator ? null : (
          <QuickApprove id={chase.id} label="Approve & send" next={`/app/shipments/${shipment.ref}`} />
        )}
        <Button href={approvalHref(chase)}>Edit</Button>
      </div>
    </Card>
  ) : null;

  const partiesList = [
    ['Shipper', parties.shipper],
    ['Consignee', parties.consignee],
    ['Carrier', parties.carrier],
    ['Origin partner', parties.partner],
  ].filter((p): p is [string, string] => Boolean(p[1]));

  const findingsList =
    moneyFindings.length > 0 ? (
      <ul
        aria-label="Money findings"
        style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 6 }}
      >
        {moneyFindings.map((f) => (
          <li key={f.id} className="m-cluster" style={{ gap: 8, fontSize: 13.5, alignItems: 'flex-start' }}>
            <CircleAlert
              size={15}
              aria-hidden
              style={{ color: 'var(--warn)', flexShrink: 0, marginTop: 2 }}
            />
            <span>
              {f.text}
              {f.href ? (
                <>
                  {' · '}
                  <a href={f.href} style={{ textDecoration: 'underline' }}>
                    Review billing
                  </a>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    ) : null;

  const moneyCard = showMoney ? (
    <Card as="section" aria-label="Money" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 className="m-h2">Money on this shipment</h2>
      <Line
        label="Billed to customer"
        value={<span className="m-num">{money(financials!.billedTotalMinor)}</span>}
      />
      <Line label="Costs so far" value={<span className="m-num">{money(financials!.costTotalMinor)}</span>} />
      <Divider />
      <Line
        strong
        label="Margin"
        value={
          <span
            className="m-num"
            style={{ color: financials!.marginMinor >= 0 ? 'var(--ok)' : 'var(--crit)' }}
          >
            {money(financials!.marginMinor)}
            {marginPercent !== null ? ` · ${marginPercent.toFixed(1)}%` : ''}
          </span>
        }
      />
      {findingsList}
      {canCheckMoney ? <CheckMoneyButton shipmentRef={shipment.ref} /> : null}
    </Card>
  ) : canCheckMoney ? (
    <Card as="section" aria-label="Money" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 className="m-h2">Money on this shipment</h2>
      <p className="m-meta" style={{ margin: 0 }}>
        The Cost Controller has not checked this shipment yet.
      </p>
      <CheckMoneyButton shipmentRef={shipment.ref} />
    </Card>
  ) : null;

  const desktop = (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Breadcrumbs items={[{ label: 'Shipments', href: '/app/shipments' }, { label: shipment.ref }]} />
        <div className="m-head" style={{ alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <h1 className="m-h1">{route}</h1>
              {chip}
            </div>
            <p className="m-sub">
              {subline.join(' · ')}
              {shipment.mblNo ? (
                <>
                  {' · B/L '}
                  <span className="m-mono">{shipment.mblNo}</span>
                </>
              ) : null}
              {shipment.awbNo ? (
                <>
                  {' · AWB '}
                  <span className="m-mono">{shipment.awbNo}</span>
                </>
              ) : null}
              {containers.length > 0 ? (
                <>
                  {containers.length === 1 ? ' · container ' : ' · containers '}
                  <span className="m-mono">{containers.join(', ')}</span>
                </>
              ) : null}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {tmsButton}
            {chase ? (
              <Button href={approvalHref(chase)} variant="primary" size="lg">
                Send chase to shipper
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      <Card as="section" aria-label="Journey">
        <JourneyTracker steps={detail.journey} />
      </Card>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card
            as="section"
            aria-label="Documents"
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <CardHeader
              title="Documents"
              action={
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                  <span className="m-num" style={{ color: 'var(--text)', fontWeight: 700 }}>
                    {row.documents.received} of {required}
                  </span>{' '}
                  received · checked by Documentation Officer
                </span>
              }
            />
            <Progress thin value={docsPercent} label="Documents received" />
            {crossCheckLine}
            {requirements.length === 0 ? (
              <EmptyState>No document requirements for this shipment.</EmptyState>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                  gap: 8,
                }}
              >
                {documentRows}
              </div>
            )}
            {otherRows.length > 0 ? (
              <>
                <h3 className="m-h3" style={{ marginTop: 6 }}>
                  Other documents
                </h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                    gap: 8,
                  }}
                >
                  {otherRows}
                </div>
              </>
            ) : null}
          </Card>
          <Card
            as="section"
            aria-label="Linked emails"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <CardHeader
              title="Linked emails"
              action={
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>
                  {emails.count} {emails.count === 1 ? 'email' : 'emails'} · linked by Operations Coordinator
                </span>
              }
            />
            {emailItems.length === 0 ? (
              <EmptyState>No emails linked to this shipment yet.</EmptyState>
            ) : (
              <Timeline label="Linked emails" items={emailItems} />
            )}
          </Card>
        </div>
        <aside style={{ flex: '2 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {chaseCard}
          {partiesList.length > 0 ? (
            <Card
              as="section"
              aria-label="Parties"
              style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
            >
              <h2 className="m-h2">Parties</h2>
              {partiesList.map(([label, name]) => (
                <Line key={label} label={label} value={name} />
              ))}
            </Card>
          ) : null}
          {moneyCard}
          <Card
            as="section"
            aria-label="Timeline"
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <CardHeader
              title="All activity"
              action={
                <a
                  href={`/app/shipments/${encodeURIComponent(shipment.ref)}/activity`}
                  style={{ fontSize: 13 }}
                >
                  See all · add a note
                </a>
              }
            />
            <Timeline
              label="Shipment timeline"
              items={events.slice(0, 8).map((e, i) => ({
                id: e.id,
                title: e.title,
                meta: `${shortDate(e.occurredAt, tz)}${e.actorRoleKey ? ` · ${CREW[e.actorRoleKey].title}` : ''}`,
                state: i === 0 ? 'now' : 'done',
              }))}
            />
          </Card>
        </aside>
      </div>
    </>
  );

  const mobileBody = (
    <>
      <MobileCard glow style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>{chip}</div>
        <h1 className="mm-h1" style={{ margin: 0 }}>
          {route}
        </h1>
        <span className="m-desc">
          {[equipment, transit?.state === 'current' ? transit.detail : null].filter(Boolean).join(' · ')}
        </span>
        <div className="mm-grid2">
          <div className="mm-stat">
            <span className="mm-stat-label">
              {keyStep.kind === 'etd'
                ? 'Departs'
                : keyStep.kind === 'ready'
                  ? 'Ready'
                  : keyStep.kind === 'location'
                    ? 'Now at'
                    : 'Arrives'}
            </span>
            <span style={{ fontWeight: 700 }}>
              {keyStep.kind === 'location' ? keyStep.label : keyStep.at ? shortDate(keyStep.at, tz) : '—'}
            </span>
          </div>
          <div className="mm-stat">
            <span className="mm-stat-label">Documents</span>
            <span style={{ fontWeight: 700 }}>
              {row.documents.received} of {required}
            </span>
          </div>
        </div>
      </MobileCard>
      <MobileSection title="Journey">
        <MobileCard>
          <Timeline
            label="Journey"
            items={detail.journey.map((s) => ({
              id: s.key,
              title: (
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={s.state === 'current' ? { color: 'var(--accent-text)' } : undefined}>
                    {s.label}
                  </span>
                  <span style={{ fontWeight: 500, color: s.blocked ? 'var(--crit)' : 'var(--faint)' }}>
                    {s.shortDetail}
                  </span>
                </span>
              ),
              state: s.state === 'done' ? 'done' : s.state === 'current' ? 'now' : 'todo',
            }))}
          />
        </MobileCard>
      </MobileSection>
      {chase ? (
        <MobileSection title="Chase waiting for you">
          <MobileCard glow style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <IconTile tone="accent">
                <CrewIcon role={chase.crewRoleKey} />
              </IconTile>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span className="m-h3">{CREW[chase.crewRoleKey].title}</span>
                <span style={{ fontSize: 12, color: 'var(--text-2)' }}>
                  {chaseTo ? `to ${chaseTo} · ` : ''}
                  {agoLabel(chase.createdAt, now)}
                </span>
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.7, whiteSpace: 'pre-line' }}>
              {draftBody(chase)}
            </p>
          </MobileCard>
        </MobileSection>
      ) : null}
      <MobileSection
        title="Documents"
        aside={<span className="mm-meta">{`${row.documents.received} of ${required} received`}</span>}
      >
        <Progress thin value={docsPercent} label="Documents received" />
        {crossCheckLine}
        <div className="m-stack" style={{ gap: 8 }}>
          {documentRows}
          {otherRows}
        </div>
      </MobileSection>
      <MobileSection title="Details">
        <MobileCard>
          {shipment.mblNo ? (
            <KeyValue label="B/L" value={<span className="m-mono">{shipment.mblNo}</span>} />
          ) : null}
          {shipment.awbNo ? (
            <KeyValue label="AWB" value={<span className="m-mono">{shipment.awbNo}</span>} />
          ) : null}
          {containers.length > 0 ? (
            <KeyValue
              label={containers.length === 1 ? 'Container' : 'Containers'}
              value={<span className="m-mono">{containers.join(', ')}</span>}
            />
          ) : null}
          {partiesList.map(([label, name]) => (
            <KeyValue key={label} label={label} value={name} />
          ))}
        </MobileCard>
      </MobileSection>
      {showMoney ? (
        <MobileSection title="Money on this shipment">
          <MobileCard>
            <KeyValue label="Billed to customer" value={money(financials!.billedTotalMinor)} />
            <KeyValue label="Costs so far" value={money(financials!.costTotalMinor)} />
            <KeyValue
              label="Margin"
              value={
                <span style={{ color: financials!.marginMinor >= 0 ? 'var(--ok)' : 'var(--crit)' }}>
                  {money(financials!.marginMinor)}
                  {marginPercent !== null ? ` · ${marginPercent.toFixed(1)}%` : ''}
                </span>
              }
            />
            {findingsList}
            {canCheckMoney ? <CheckMoneyButton shipmentRef={shipment.ref} /> : null}
          </MobileCard>
        </MobileSection>
      ) : null}
      <MobileSection
        title="Linked emails"
        aside={<span className="mm-meta">{`${emails.count} emails`}</span>}
      >
        <MobileCard>
          {emailItems.length === 0 ? (
            <EmptyState>No emails linked yet.</EmptyState>
          ) : (
            <Timeline label="Linked emails" items={emailItems} />
          )}
        </MobileCard>
      </MobileSection>
      <MobileSection
        title="All activity"
        aside={
          <a href={`/app/shipments/${encodeURIComponent(shipment.ref)}/activity`} className="mm-meta">
            See all
          </a>
        }
      >
        <MobileCard>
          {events.length === 0 ? (
            <EmptyState>No activity yet.</EmptyState>
          ) : (
            <Timeline
              label="Shipment timeline"
              items={events.slice(0, 8).map((e, i) => ({
                id: e.id,
                title: e.title,
                meta: `${shortDate(e.occurredAt, tz)}${e.actorRoleKey ? ` · ${CREW[e.actorRoleKey].title}` : ''}`,
                state: i === 0 ? 'now' : 'done',
              }))}
            />
          )}
        </MobileCard>
      </MobileSection>
    </>
  );

  return (
    <AppScreen
      active="shipments"
      desktop={desktop}
      mobile={{
        title: shipment.ref,
        subtitle: [
          parties.customer ? displayOrganizationName(parties.customer) : null,
          modeLabel(shipment.mode, shipment.containers, shipment.packageType, 'compact'),
        ]
          .filter(Boolean)
          .join(' · '),
        back: { href: '/app/shipments', label: 'Back to shipments' },
        body: mobileBody,
        actionBar: chase ? (
          <>
            <Button href={approvalHref(chase)} size="lg">
              Edit chase
            </Button>
            {user.operator ? null : (
              <QuickApprove id={chase.id} label="Send chase" next={`/app/shipments/${shipment.ref}`} />
            )}
          </>
        ) : undefined,
      }}
    />
  );
}
