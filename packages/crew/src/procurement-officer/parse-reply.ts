import { callAi } from '@marsa/ai';
import { procurementState } from '@marsa/core/freight';
import { currencyExponent } from '@marsa/core/format';
import { DEFAULT_AI_THRESHOLDS } from '@marsa/core/thresholds';
import { approvalsRepo, inboxRepo, quotesRepo, rateRequestsRepo, writeAudit } from '@marsa/db';
import { priceFromPartnerRates } from '../pricing-officer/partner-rates';
import { attachmentText } from '../shared/attachments';
import { tellSales } from '../shared/tell-sales';
import { fillGapFromReply } from '../tender-analyst/gaps';
import type { PricingOutcome } from '../pricing-officer/price-quote';
import type { ProcurementDeps } from './request-rates';

// A partner's reply (02 §3.7 steps 5–7): found by the `[RR-<n>]` reference and the sender's organisation
// (a colleague forwarding it still counts), read by the AI (`rates.parse_reply`), stored with amounts in
// minor units, and once enough partners answered the Pricing Officer completes the quote. Out-of-office
// replies are ignored and the deadline stands.

export type ParseReplyOutcome =
  | { kind: 'not_found' | 'unknown_partner' | 'out_of_office' | 'unreadable' | 'closed' }
  | { kind: 'question'; questions: string[] }
  | {
      kind: 'recorded';
      declined: boolean;
      replied: number;
      recipients: number;
      priced: PricingOutcome | null;
    };

const REF = /\bRR-(\d+)\b/i;

/** "RR-1042" from a subject or body, if any. */
export function rateRequestRefOf(text: string | null | undefined): string | null {
  const m = REF.exec(text ?? '');
  return m ? `RR-${m[1]}` : null;
}

export async function parseRateReply(
  deps: ProcurementDeps,
  input: { messageId: string },
): Promise<ParseReplyOutcome> {
  const { scope, rules, now } = deps;
  const message = await inboxRepo.getForProcessing(scope, input.messageId);
  const ref = rateRequestRefOf(message?.subject) ?? rateRequestRefOf(message?.bodyText);
  const request = message && ref ? await rateRequestsRepo.requestByRef(scope, ref) : null;
  if (!message || !request) return { kind: 'not_found' };
  const sender = (message.fromAddress ?? '').toLowerCase();
  const domain = sender.split('@')[1] ?? '';
  const partner =
    request.recipients.find(
      (r) => message.organizationId !== null && r.partnerId === message.organizationId,
    ) ??
    request.recipients.find(
      (r) => r.emails.some((e) => e.toLowerCase() === sender) || r.emailDomains.includes(domain),
    );
  if (!partner) return { kind: 'unknown_partner' };
  // A reply to a request never sent, or already closed, changes nothing.
  if (request.status === 'drafted' || request.status === 'closed') return { kind: 'closed' };
  const attachmentsText = deps.storage ? await attachmentText(scope, deps.storage, message.id) : null;

  const parsed = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'procurement_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'rates.parse_reply',
    input: {
      originalRequest: {
        ref: `[${request.ref}]`,
        lane: `${String(request.lane.origin ?? '')} → ${String(request.lane.destination ?? '')}`,
        cargo: JSON.stringify(request.cargo).slice(0, 400),
      },
      reply: {
        from: message.fromAddress,
        subject: message.subject,
        bodyText: (message.bodyText ?? '').slice(0, 12_000),
      },
      attachmentsText,
    },
    subject: request.quoteId ? { type: 'quote', id: request.quoteId } : undefined,
    memoryScope: { organizationId: partner.partnerId },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!parsed.ok) {
    if (parsed.error.retryable) throw new Error(`rates.parse_reply: ${parsed.error.message}`);
    return { kind: 'unreadable' };
  }
  const p = parsed.data;
  if (p.isOutOfOffice) return { kind: 'out_of_office' };
  const minor = (amount: number | null, currency: string | null) =>
    amount === null ? null : Math.round(amount * 10 ** currencyExponent(currency ?? 'AED'));
  // Only a real "no" is a decline. Questions go to the team and the partner stays asked; a reply with no
  // price, no "no" and no question (an unreadable attachment) goes to a person as well.
  if (!p.quoted && p.declinedReason === null) {
    await tellSales(deps, request.quoteId, {
      title:
        p.questions.length > 0
          ? `${partner.name} has a question about ${request.ref}`
          : `${partner.name}'s reply to ${request.ref} needs a person`,
      body: p.questions.length > 0 ? p.questions.join(' · ') : (message.subject ?? null),
    });
    return p.questions.length > 0 ? { kind: 'question', questions: p.questions } : { kind: 'unreadable' };
  }
  const declined = !p.quoted;
  const currency = p.currency.value?.toUpperCase() ?? null;
  const recorded = await rateRequestsRepo.recordResponse(scope, {
    rateRequestId: request.id,
    partnerId: partner.partnerId,
    messageId: message.id,
    declined,
    priceLines: p.lines
      .filter((l) => l.amount.value !== null)
      .map((l) => ({
        description: l.description.value ?? '',
        amountMinor: minor(l.amount.value, l.currency.value ?? currency),
        currency: (l.currency.value ?? currency ?? '').toUpperCase(),
        basis: l.basis.value ?? 'unknown',
      })),
    // A total the reply does not support is not a price: the lines (grounded on their own) stand instead.
    totalMinor: p.total.confidence < DEFAULT_AI_THRESHOLDS.review ? null : minor(p.total.value, currency),
    currency,
    validUntil:
      p.validUntil.value && /^\d{4}-\d{2}-\d{2}$/.test(p.validUntil.value) ? p.validUntil.value : null,
    transitDays: p.transitDays.value,
    conditions: [...p.conditions, ...p.exclusions].join('; ') || null,
    confidence: parsed.confidence ?? null,
    now,
  });
  await writeAudit(scope, {
    action: 'rate_reply.parsed',
    summary: `Procurement Officer read ${partner.name}'s ${declined ? 'decline' : 'rate'} (${request.ref})`,
    subjectType: 'rate_request',
    subjectId: request.id,
    details: { partnerId: partner.partnerId, declined, messageId: message.id },
    feed: true,
  });
  // A tender's gap lane asked of partners (02 §3.12 step 5): a price fills it.
  if (!declined && request.lane.tenderId)
    await fillGapFromReply(deps, {
      lane: request.lane,
      partnerName: partner.name,
      ref: request.ref,
      totalMinor: p.total.confidence < DEFAULT_AI_THRESHOLDS.review ? null : minor(p.total.value, currency),
      currency,
      validUntil:
        p.validUntil.value && /^\d{4}-\d{2}-\d{2}$/.test(p.validUntil.value) ? p.validUntil.value : null,
      transitDays: p.transitDays.value,
    });
  let priced: PricingOutcome | null = null;
  const state = procurementState({
    replied: recorded.replied,
    minResponses: Math.min(rules.procurement.minResponsesToProceed, recorded.recipients),
    deadlinePassed: request.deadlineAt !== null && request.deadlineAt <= now,
    extended: false,
  });
  if (state === 'proceed' && request.quoteId) {
    // A rate that comes after the draft was made (the "Wait" on the approval): the waiting draft is
    // withdrawn and the quote priced again with every reply (09 scenario 6, 4 of 4 in).
    if (!declined) await redoWaitingDraft(deps, request.quoteId);
    priced = await priceFromPartnerRates({ ...deps }, { quoteId: request.quoteId });
  }
  return { kind: 'recorded', declined, replied: recorded.replied, recipients: recorded.recipients, priced };
}

/** Withdraws a quote's pending draft so the next pricing replaces it; a draft already decided stays. */
async function redoWaitingDraft(deps: ProcurementDeps, quoteId: string): Promise<void> {
  const quote = await quotesRepo.getQuoteDetail(deps.scope, quoteId);
  if (quote?.status !== 'pending_approval') return;
  const { decisions } = await quotesRepo.quoteActivity(deps.scope, quoteId, null);
  const waiting = decisions.find((d) => d.kind === 'send_quote' && d.status === 'pending');
  if (!waiting) return;
  if (
    !(await approvalsRepo.cancelApproval(
      deps.scope,
      waiting.id,
      'A new partner rate arrived: drafted again',
      deps.now,
    ))
  )
    return;
  await quotesRepo.setQuoteStatus(deps.scope, quoteId, { status: 'needs_rates', now: deps.now });
}
