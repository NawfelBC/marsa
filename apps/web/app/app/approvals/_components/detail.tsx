import { clockTime } from '@marsa/core/metrics';
import { AskCustomer } from './ask-customer';
import { formatMoney } from '@marsa/core/format';
import { Chip } from '@marsa/ui/legacy';
import { AutoRefresh } from '../../../_components/auto-refresh';
import { queueHref, type Detail, type Queue } from '../_lib/load';
import {
  ChecksCard,
  CompactBreakdown,
  CustomerCard,
  KindFacts,
  OptionCards,
  OriginalRequest,
  PriceBreakdown,
  QuoteFields,
} from './evidence';
import { ApprovalWorkbench } from './workbench';

// One approval's detail in either layout: the frame is common, the evidence depends on the kind
// (02 §2.5.2; send_quote is the designed example, Q-1194).

const MODE_WORD: Record<string, string> = { air: 'Air', sea_fcl: 'Sea', sea_lcl: 'Sea', road: 'Road' };

const PRIMARY: Partial<Record<string, string>> = {
  post_supplier_invoice: 'Approve & post',
  bill_unbilled_cost: 'Approve & bill',
  link_message: 'Link email',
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
      {quote.customerName ?? '—'}
      {quote.request?.receivedAt ? ` · received ${clockTime(quote.request.receivedAt, tz)}` : ''} ·{' '}
      <span className="m-mono">{quote.number}</span>
      {quote.shipmentRef ? (
        <>
          {' '}
          · shipment{' '}
          <a className="m-mono" href={`/app/shipments/${quote.shipmentRef}`} style={{ color: 'inherit' }}>
            {quote.shipmentRef}
          </a>
        </>
      ) : null}
    </>
  ) : (
    <>
      {approval.summary}
      {detail.shipment ? (
        <>
          {' '}
          · shipment{' '}
          <a className="m-mono" href={`/app/shipments/${detail.shipment.ref}`}>
            {detail.shipment.ref}
          </a>
        </>
      ) : null}
    </>
  );
  const checks = isQuote
    ? detail.quoteChecks
    : approval.kind === 'post_supplier_invoice'
      ? detail.invoiceChecks
      : detail.mismatchChecks;
  const options = (quote?.options ?? []) as Array<{ totalMinor?: number; currency?: string }>;
  const best = options.reduce<number | null>(
    (min, o) => (o.totalMinor !== undefined && (min === null || o.totalMinor < min) ? o.totalMinor : min),
    null,
  );
  const passed = checks.filter((c) => c.result === 'pass').length;
  const sending = approval.status === 'approved' || approval.status === 'executing';
  const next = detail.next ?? null;
  const usual = detail.customer ? detail.customer.usuallyPicks : null;

  return (
    <>
      {sending ? <AutoRefresh seconds={3} /> : null}
      <ApprovalWorkbench
        id={approval.id}
        status={approval.status}
        title={title}
        crewLabel={`${detail.crewTitle} · ${detail.crewAssists}`}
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
        message={detail.message}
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
        extraActions={isQuote ? <AskCustomer approvalId={detail.approval.id} size="lg" /> : null}
        headerChips={
          variant === 'mobile' && isQuote ? (
            <>
              {passed > 0 ? (
                <Chip tone="ok" dot>
                  {passed} checks passed
                </Chip>
              ) : null}
              {best !== null ? (
                <Chip tone="accent">Best {formatMoney(best, options[0]?.currency ?? 'AED')}</Chip>
              ) : null}
            </>
          ) : null
        }
        main={
          isQuote ? (
            <>
              <QuoteFields detail={detail} />
              <PriceBreakdown detail={detail} timeZone={tz} />
            </>
          ) : (
            <KindFacts detail={detail} timeZone={tz} />
          )
        }
        aside={
          isQuote ? (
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
              <QuoteFields detail={detail} />
              <OriginalRequest detail={detail} timeZone={tz} />
              <h2 className="m-h3" style={{ margin: '4px 0 0' }}>
                Options
              </h2>
              <OptionCards
                detail={detail}
                usuallyPicks={usual === 'cheapest' ? 'cheapest' : usual === 'fastest' ? 'fastest' : null}
              />
              <CompactBreakdown detail={detail} timeZone={tz} />
              <ChecksCard checks={checks} />
            </>
          ) : (
            <>
              <KindFacts detail={detail} timeZone={tz} />
              <ChecksCard checks={checks} />
            </>
          )
        }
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
