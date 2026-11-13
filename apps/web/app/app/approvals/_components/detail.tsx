import { draftSegments, tracedCount } from '@marsa/core/evidence-trace';
import { elapsedLabel } from '@marsa/core/live';
import { agoLabel, clockTime } from '@marsa/core/metrics';
import { Button, Panel, Section } from '@marsa/ui';
import { Play } from 'lucide-react';
import { EvidenceBoard } from './evidence-board';
import { AddSupplier } from './add-supplier';
import { LegPlanPanel } from '../../_components/leg-plan';
import { AskCustomer } from './ask-customer';
import { formatMoney } from '@marsa/core/format';
import { AutoRefresh } from '../../../_components/auto-refresh';
import { queueHref, type Detail, type Queue } from '../_lib/load';
import {
  ChecksCard,
  CustomerCard,
  KindFacts,
  OriginalRequest,
  PriceBreakdown,
  QuoteFields,
} from './evidence';
import { ApprovalWorkbench } from './workbench';

// One approval's detail in either layout: the frame is common, the evidence depends on the kind
// (02 §2.5.2; send_quote is the designed example, Q-1194).

const MODE_WORD: Record<string, string> = { air: 'Air', sea_fcl: 'Sea', sea_lcl: 'Sea', road: 'Road' };

/** The header badge: what kind of decision this is. */
const KIND_WORD: Record<string, string> = {
  send_quote: 'Quote',
  send_email: 'Email',
  send_whatsapp: 'WhatsApp',
  send_chase: 'Chase',
  send_followup: 'Follow-up',
  send_payment_reminder: 'Reminder',
  send_rate_requests: 'Rate request',
  post_supplier_invoice: 'Invoice',
  resolve_mismatch: 'Mismatch',
  bill_unbilled_cost: 'Billing',
  submit_tender: 'Tender',
  link_message: 'Email to file',
  import_rate_sheet: 'Rate sheet',
};

const PRIMARY: Partial<Record<string, string>> = {
  send_rate_requests: 'Approve & send',
  post_supplier_invoice: 'Approve & post',
  bill_unbilled_cost: 'Approve & bill',
  link_message: 'Link email',
  import_rate_sheet: 'Approve & import',
  submit_tender: 'Approve & submit',
};

function statusText(detail: Detail, timeZone: string): string | null {
  const a = detail.approval;
  // Approved by a policy the operator unlocked, not by a person (02 §2.5.3).
  const byPolicy = a.decisionNote?.startsWith('policy:') ? ' by policy' : '';
  switch (a.status) {
    case 'approved':
    case 'executing':
      return `Sending${byPolicy}…`;
    case 'executed':
      if (detail.handSend?.sentAt)
        return `Sent from your mailbox ${clockTime(new Date(detail.handSend.sentAt), timeZone)}`;
      return a.executedAt ? `Sent${byPolicy} ${clockTime(a.executedAt, timeZone)}` : `Sent${byPolicy}`;
    case 'copied':
      return detail.handSend
        ? 'Ready to send from your mailbox'
        : 'Copied · nothing was sent (draft-only mode)';
    case 'rejected':
      return `Rejected${a.deciderName ? ` by ${a.deciderName}` : ''}`;
    case 'expired':
      return 'Expired before anyone decided';
    case 'cancelled':
      return `Withdrawn${a.decisionNote ? `: ${a.decisionNote}` : ''}`;
    default:
      return null;
  }
}

export function ApprovalDetail({
  detail,
  queue,
  variant,
}: {
  detail: Detail;
  queue: Queue;
  variant: 'desktop' | 'mobile';
}) {
  const { approval, quote } = detail;
  const tz = queue.tenant.timezone;
  const isQuote = approval.kind === 'send_quote' && quote !== null;
  const title = isQuote
    ? `${MODE_WORD[quote.mode ?? ''] ?? ''} freight, ${quote.originName ?? quote.originCode} → ${quote.destinationName ?? quote.destinationCode}`.trim()
    : approval.title;
  const context = isQuote ? (
    <>
      {quote.customerName ?? '—'} ·{' '}
      <a href={`/app/quotes/${quote.id}`} className="lnk num">
        {quote.number}
      </a>
      {quote.shipmentRef ? (
        <>
          {' '}
          · shipment <a href={`/app/shipments/${quote.shipmentRef}`}>{quote.shipmentRef}</a>
        </>
      ) : null}
      {quote.request?.receivedAt
        ? ` · received ${clockTime(quote.request.receivedAt, tz)}${quote.request.channel ? ` by ${quote.request.channel}` : ''}`
        : ''}
    </>
  ) : (
    <>
      {approval.summary}
      {detail.shipment ? (
        <>
          {' '}
          · shipment <a href={`/app/shipments/${detail.shipment.ref}`}>{detail.shipment.ref}</a>
        </>
      ) : null}
    </>
  );
  const contextShort = isQuote ? (
    <>
      {quote.customerName ?? '—'}
      {quote.request?.receivedAt ? ` · received ${clockTime(quote.request.receivedAt, tz)}` : ''}
    </>
  ) : undefined;
  const checks = isQuote
    ? detail.quoteChecks
    : approval.kind === 'post_supplier_invoice'
      ? detail.invoiceChecks
      : detail.mismatchChecks;
  const sending = approval.status === 'approved' || approval.status === 'executing';
  // Where every number came from (§8): only for a quote with stored evidence and a draft to mark.
  const segments =
    isQuote && detail.trace && detail.message ? draftSegments(detail.message.body, detail.trace.items) : null;
  const counts = segments ? tracedCount(segments) : null;
  const board = (variant: 'desktop' | 'phone') =>
    segments && counts && detail.trace && detail.message ? (
      <EvidenceBoard
        segments={segments}
        items={detail.trace.items}
        sources={detail.trace.sources}
        traced={counts.traced}
        total={counts.total}
        checks={checks.map((c) => ({ label: c.message, ok: c.result === 'pass' }))}
        draftLabel={`${detail.message.language === 'ar' ? 'Arabic' : 'English'} · to ${quote?.request?.fromName ?? 'the customer'}${quote?.customerName ? `, ${quote.customerName}` : ''}`}
        variant={variant}
      />
    ) : null;
  const replay =
    detail.replaySeconds !== null ? (
      <Button variant="ghost" href={`/app/approvals/${approval.id}/replay`}>
        <Play size={12} fill="currentColor" strokeWidth={0} aria-hidden />
        Replay · {elapsedLabel(detail.replaySeconds)}
      </Button>
    ) : null;
  const next = detail.next ?? null;

  // FEATURES-WOW §8 (design/screens/Approvals): the recorded steps, then what approving does — each line
  // from the stored trace or the draft itself, so it never promises what the code does not do.
  const hms = (iso: string) =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone: tz,
    }).format(new Date(iso));
  const made =
    detail.replaySteps.length > 0 && detail.replaySeconds !== null ? (
      <section className="ap-flow" aria-label="How this draft was made">
        <div className="ap-flow-h">
          <b>
            How this draft was made · <span className="num">{elapsedLabel(detail.replaySeconds)}</span>
          </b>
          <a href={`/app/approvals/${approval.id}/replay`} className="lnk">
            Watch the replay
          </a>
        </div>
        <ol className="ap-steps" style={{ ['--n' as string]: detail.replaySteps.length }}>
          {detail.replaySteps.map((st, i) => (
            <li key={i}>
              <i aria-hidden="true" />
              <span className="mono">{hms(st.at)}</span>
              <span>{st.label}</span>
            </li>
          ))}
        </ol>
      </section>
    ) : null;
  const to =
    detail.message?.channel === 'email'
      ? (detail.message.to[0]?.name ?? detail.message.to[0]?.email ?? null)
      : (detail.message?.to ?? null);
  const optionCount = Array.isArray(quote?.options) ? quote.options.length : 0;
  const whenApproved =
    isQuote && detail.message && to && approval.status === 'pending' ? (
      <section className="ap-flow" aria-label="When you approve">
        <div className="ap-flow-h">
          <b>When you approve</b>
          <span>Nothing is sent before that</span>
        </div>
        <ol className="ap-next">
          <li>
            <b>1</b>
            <span>
              The reply goes to {to}
              {detail.fromAddress ? ` from ${detail.fromAddress}` : ''}
              {optionCount > 1 ? `, with ${optionCount === 2 ? 'both' : `all ${optionCount}`} options` : ''}.
            </span>
          </li>
          <li>
            <b>2</b>
            <span>
              {quote?.number ?? 'The quote'} moves to Sent.
              {detail.followUpDays
                ? ` If there's no reply in ${detail.followUpDays} working ${detail.followUpDays === 1 ? 'day' : 'days'}, the Sales Coordinator drafts a follow-up for your approval.`
                : ''}
            </span>
          </li>
        </ol>
      </section>
    ) : null;

  return (
    <>
      {sending ? <AutoRefresh seconds={3} /> : null}
      <ApprovalWorkbench
        id={approval.id}
        status={approval.status}
        title={title}
        crewLabel={`Drafted by ${detail.crewTitle} · ${agoLabel(approval.createdAt, queue.now)}`}
        kindLabel={KIND_WORD[approval.kind] ?? 'Decision'}
        contextShort={contextShort}
        context={context}
        primaryLabel={
          detail.forwardingOnly
            ? 'Approve'
            : (PRIMARY[approval.kind] ?? (detail.message ? 'Approve & send' : 'Approve'))
        }
        sendsOut={
          !detail.forwardingOnly &&
          approval.kind !== 'link_message' &&
          (detail.message !== null || PRIMARY[approval.kind] !== undefined)
        }
        handSendMessage={
          approval.status === 'copied' && detail.handSend !== null && !detail.handSend.sentAt
            ? detail.handSendMessage
            : null
        }
        decidable={detail.decidable && detail.payloadValid}
        rejectable={detail.decidable}
        rejectBlockedReason={detail.blockedReason}
        blockedReason={
          detail.payloadValid ? detail.blockedReason : 'This draft cannot be approved: it is incomplete.'
        }
        crewMode={detail.crewMode}
        // A batch shows each supplier's email in its own list (M15), not one draft.
        message={detail.rateBatch ? null : detail.message}
        rateBatch={detail.rateBatch?.suppliers}
        rateBatchNeedsPick={detail.rateBatch?.needsPick}
        rateBatchAdd={
          detail.rateBatch && detail.decidable ? (
            <AddSupplier
              approvalId={approval.id}
              choices={detail.rateBatch.addable}
              actingAs={queue.user.operator ? queue.user.name : null}
            />
          ) : null
        }
        fromAddress={detail.fromAddress}
        payload={detail.payload}
        nextHref={next ? queueHref(queue.dept, next.id) : queueHref(queue.dept)}
        actingAs={queue.user.operator ? queue.user.name : null}
        statusText={statusText(detail, tz)}
        executionError={approval.status === 'failed' ? approval.executionError : null}
        variant={variant}
        failedChecks={detail.failedChecks}
        linkChoices={
          approval.kind === 'link_message'
            ? detail.candidates.map((c) => ({ id: c.id, label: c.ref }))
            : undefined
        }
        signedByApprover={detail.signedByApprover}
        batch={
          approval.kind === 'post_supplier_invoice' && detail.invoices.length > 1
            ? detail.invoices.map((i) => ({
                id: i.id,
                label: [
                  i.invoiceNumber ?? 'No number',
                  i.supplierName,
                  i.totalMinor === null ? null : formatMoney(i.totalMinor, i.currency),
                ]
                  .filter(Boolean)
                  .join(' · '),
              }))
            : undefined
        }
        rateMemory={isQuote ? memoryOf(approval.evidence.rateMemory, quote.id) : null}
        notice={
          [
            approval.status === 'pending' && detail.forwardingOnly
              ? 'Your company forwards its email to Marsa: approving does not send this. You send it from your own mailbox.'
              : null,
            detail.customerReply
              ? `New message from the customer since this was drafted${detail.customerReply.subject ? `: “${detail.customerReply.subject}”` : ''}.`
              : null,
            repeatNotice(approval.evidence.repeatOf),
            Array.isArray(approval.evidence.otherRoutes) && approval.evidence.otherRoutes.length
              ? `The email also asks for ${approval.evidence.otherRoutes.join(', ')}: each is its own quote, waiting for a person.`
              : null,
          ]
            .filter(Boolean)
            .join(' ') || null
        }
        extraActions={
          <>
            {replay}
            {isQuote ? <AskCustomer approvalId={detail.approval.id} /> : null}
          </>
        }
        draftInMain={segments !== null}
        // The evidence board carries the request's numbers on desktop (design: no facts strip with it).
        facts={isQuote && !(segments && variant === 'desktop') ? <QuoteFields detail={detail} /> : null}
        main={
          isQuote ? (
            <>
              {board('desktop')}
              {made}
              {whenApproved}
              <PriceBreakdown detail={detail} timeZone={tz} />
              <MemoryContext lines={approval.evidence.memoryContext} />
            </>
          ) : (
            <>
              {detail.rateBatch ? (
                <LegPlanPanel
                  planText={detail.rateBatch.plan.planText}
                  rows={detail.rateBatch.plan.rows}
                  edit={detail.rateBatch.plan.edit}
                />
              ) : null}
              <KindFacts detail={detail} timeZone={tz} />
            </>
          )
        }
        aside={
          isQuote && segments ? null : isQuote ? (
            <>
              <OriginalRequest detail={detail} timeZone={tz} />
              <ChecksCard checks={checks} />
              <CustomerCard detail={detail} />
            </>
          ) : checks.length > 0 ? (
            <ChecksCard checks={checks} />
          ) : null
        }
        mobileBefore={
          isQuote ? (
            <>
              <QuoteFields detail={detail} compact />
              {board('phone')}
              <PriceBreakdown detail={detail} timeZone={tz} variant="mobile" />
              <MemoryContext lines={approval.evidence.memoryContext} />
            </>
          ) : (
            <>
              {detail.rateBatch ? (
                <LegPlanPanel
                  planText={detail.rateBatch.plan.planText}
                  rows={detail.rateBatch.plan.rows}
                  edit={detail.rateBatch.plan.edit}
                />
              ) : null}
              <KindFacts detail={detail} timeZone={tz} />
            </>
          )
        }
        mobileChecks={<ChecksCard checks={checks} folded />}
        mobileAfterDraft={isQuote ? <OriginalRequest detail={detail} timeZone={tz} variant="mobile" /> : null}
        mobileAfter={isQuote ? <CustomerCard detail={detail} /> : null}
        mobileExtraActions={
          isQuote ? <AskCustomer approvalId={detail.approval.id} label="Ask customer a question" /> : null
        }
      />
    </>
  );
}

/** The same lane quoted to this customer this week (02 §3.6 edge case 9): the reply already says so. */
function repeatNotice(repeat: unknown): string | null {
  if (!repeat || typeof repeat !== 'object') return null;
  const r = repeat as { number?: unknown; samePrice?: unknown };
  if (typeof r.number !== 'string') return null;
  return r.samePrice
    ? `Same lane and price as ${r.number}, sent this week; the reply refers to it.`
    : `Same lane as ${r.number}, sent this week, at a different price; the reply says rates changed.`;
}

/** The banner of a quote priced from rate memory (02 §3.6b), from the approval's evidence. */
function memoryOf(evidence: unknown, quoteId: string): { banner: string; quoteId: string } | null {
  if (!evidence || typeof evidence !== 'object') return null;
  const banner = (evidence as { banner?: unknown }).banner;
  return typeof banner === 'string' ? { banner, quoteId } : null;
}

/** What rate memory knows about the lane when a sheet rate priced it: context only, the price unchanged. */
function MemoryContext({ lines }: { lines: unknown }) {
  const list = Array.isArray(lines) ? lines.filter((l): l is string => typeof l === 'string') : [];
  if (list.length === 0) return null;
  return (
    <Section
      title="Rate memory"
      level="h3"
      action={<span className="meta">From past emails · price unchanged</span>}
    >
      <Panel padded as="div">
        <ul className="ap-memory-lines">
          {list.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Panel>
    </Section>
  );
}
