import { createHash } from 'node:crypto';
import { callAi } from '@marsa/ai';
import type { Mode, RateResponseSource } from '@marsa/core/enums';
import { procurementState, type Offer } from '@marsa/core/freight';
import { currencyExponent, formatMoney } from '@marsa/core/format';
import { dedupeMaterial } from '@marsa/core/rate-memory';
import { DEFAULT_AI_THRESHOLDS } from '@marsa/core/thresholds';
import { localDateString } from '@marsa/core/time';
import {
  approvalsRepo,
  inboxRepo,
  quotesRepo,
  rateMemoryRepo,
  rateRequestsRepo,
  supplierContactsRepo,
  tenantsRepo,
  writeAudit,
} from '@marsa/db';
import { priceFromPartnerRates } from '../pricing-officer/partner-rates';
import { attachmentImages, attachmentText } from '../shared/attachments';
import { tellSales } from '../shared/tell-sales';
import { fillGapFromReply } from '../tender-analyst/gaps';
import type { PricingOutcome } from '../pricing-officer/price-quote';
import { compareRequest, planOf } from './compare';
import { observationOfOffer, offerFromParse } from './offer';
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
  input: {
    messageId: string;
    /** "Add reply" (B252): the request and supplier a person chose; the text needs no reference. */
    rateRequestId?: string;
    partnerId?: string;
    source?: RateResponseSource;
  },
): Promise<ParseReplyOutcome> {
  const { scope, rules, now } = deps;
  const message = await inboxRepo.getForProcessing(scope, input.messageId);
  if (!message) return { kind: 'not_found' };
  const ref = input.rateRequestId
    ? ((await rateRequestsRepo.requestByIdWithQuote(scope, input.rateRequestId))?.ref ?? null)
    : (rateRequestRefOf(message.subject) ?? rateRequestRefOf(message.bodyText));
  const request = ref ? await rateRequestsRepo.requestByRef(scope, ref) : null;
  if (!request) return { kind: 'not_found' };
  const sender = (message.fromAddress ?? '').toLowerCase();
  const domain = sender.split('@')[1] ?? '';
  const partner = input.partnerId
    ? request.recipients.find((r) => r.partnerId === input.partnerId)
    : // The contact the request went to (B271), then the organisation the message is linked to, then any
      // address or domain of the supplier.
      (request.recipients.find((r) => r.contactEmail !== null && r.contactEmail.toLowerCase() === sender) ??
      request.recipients.find(
        (r) => message.organizationId !== null && r.partnerId === message.organizationId,
      ) ??
      request.recipients.find(
        (r) => r.emails.some((e) => e.toLowerCase() === sender) || r.emailDomains.includes(domain),
      ));
  if (!partner) return { kind: 'unknown_partner' };
  // A reply to a request never sent changes nothing. One after the request closed is late: still read,
  // kept and compared (B256).
  const neverSent =
    request.status === 'drafted' || (request.status === 'closed' && typeof request.lane.sentAt !== 'string');
  if (neverSent) return { kind: 'closed' };
  const attachmentsText = deps.storage ? await attachmentText(scope, deps.storage, message.id) : null;
  const images = deps.storage ? await attachmentImages(scope, deps.storage, message.id) : [];
  const source: RateResponseSource =
    input.source ?? (message.headers['x-marsa-simulated'] ? 'simulated' : 'email');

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
        // The reference is a counter: the model does not need it, and a recording must not depend on it.
        ref: '[RR]',
        lane: `${String(request.lane.origin ?? '')} → ${String(request.lane.destination ?? '')}`,
        cargo: JSON.stringify(request.cargo).slice(0, 400),
      },
      channel: source === 'pasted' || source === 'screenshot' ? 'whatsapp' : 'email',
      reply: {
        from: message.fromAddress,
        subject: message.subject?.replace(/\bRR-\d+\b/gi, 'RR') ?? null,
        bodyText: (message.bodyText ?? '').replace(/\bRR-\d+\b/gi, 'RR').slice(0, 12_000),
      },
      attachmentsText,
      hasImage: images.length > 0,
    },
    ...(images.length ? { files: images } : {}),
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
  // Only a real "no" is a decline. Questions go to the team and the supplier stays asked; a reply with no
  // price, no "no" and no question (an unreadable attachment) goes to a person as well.
  const offer = p.quoted ? offerFromParse(p) : null;
  if (!offer && p.declinedReason === null) {
    await tellSales(deps, request.quoteId, {
      title:
        p.questions.length > 0
          ? `${partner.name} has a question about ${request.ref}`
          : `${partner.name}'s reply to ${request.ref} needs a person`,
      body: p.questions.length > 0 ? p.questions.join(' · ') : (message.subject ?? null),
    });
    return p.questions.length > 0 ? { kind: 'question', questions: p.questions } : { kind: 'unreadable' };
  }
  const declined = offer === null;
  const quote = request.quoteId ? await quotesRepo.getQuoteDetail(scope, request.quoteId) : null;
  // Late (B256): the request closed (the deadline passed and the quote was priced from what was in), or
  // the quote already went to the customer. A reply while the draft still waits re-prices it instead.
  const late =
    request.status === 'closed' ||
    (quote !== null && ['sent', 'won', 'lost', 'expired', 'cancelled'].includes(quote.status));
  const currency = offer?.currency ?? null;
  // Which of the supplier's people answered (B271): their reply rate ranks them next time.
  const replier = (await supplierContactsRepo.routableContacts(scope, [partner.partnerId]))
    .get(partner.partnerId)
    ?.find((c) => c.email !== null && c.email.toLowerCase() === sender);
  const recorded = await rateRequestsRepo.recordResponse(scope, {
    rateRequestId: request.id,
    partnerId: partner.partnerId,
    contactId: replier?.id ?? null,
    messageId: message.id,
    declined,
    priceLines: (offer?.lines ?? []).map((l) => ({
      description: l.name,
      amountMinor: l.amountMinor,
      currency: l.currency,
      basis: l.basis,
      kind: l.kind,
    })),
    // A total the reply does not support is not a price: the lines (grounded on their own) stand instead.
    totalMinor:
      p.total.confidence < DEFAULT_AI_THRESHOLDS.review || p.total.value === null || !currency
        ? null
        : Math.round(p.total.value * 10 ** currencyExponent(currency)),
    currency,
    validUntil: offer?.validUntil.value ?? null,
    transitDays: offer?.transitDays.value ?? null,
    conditions: [...p.conditions, ...p.exclusions].join('; ') || null,
    confidence: parsed.confidence ?? null,
    offer: offer as unknown as Record<string, unknown> | null,
    source,
    late,
    leg: partner.leg,
    now,
  });
  await writeAudit(scope, {
    action: 'rate_reply.parsed',
    summary: `Procurement Officer read ${partner.name}'s ${declined ? 'decline' : late ? 'late rate' : 'rate'} (${request.ref})`,
    subjectType: 'rate_request',
    subjectId: request.id,
    details: { partnerId: partner.partnerId, declined, late, source, messageId: message.id },
    feed: true,
  });
  const comparison = await compareRequest(deps, request.id, { keepRecommendation: late });
  if (offer && !recorded.already)
    await rememberOffer(deps, { request, partnerId: partner.partnerId, offer, message });
  // A tender's gap lane asked of partners (02 §3.12 step 5): a price fills it.
  if (!declined && request.lane.tenderId)
    await fillGapFromReply(deps, {
      lane: request.lane,
      partnerName: partner.name,
      ref: request.ref,
      totalMinor:
        recorded.responseId && comparison
          ? (comparison.rows.find((r) => r.id === recorded.responseId)?.allInMinor ?? null)
          : null,
      currency: comparison ? comparison.currency : currency,
      validUntil: offer?.validUntil.value ?? null,
      transitDays: offer?.transitDays.value ?? null,
    });
  if (late) {
    // A retried job found its reply stored: sales were told the first time.
    if (!declined && !recorded.already && recorded.responseId && quote)
      await checkBetterRate(deps, {
        quote,
        request,
        responseId: recorded.responseId,
        partnerName: partner.name,
      });
    return {
      kind: 'recorded',
      declined,
      replied: recorded.replied,
      recipients: recorded.recipients,
      priced: null,
    };
  }
  let priced: PricingOutcome | null = null;
  const state = procurementState({
    replied: recorded.freightReplied,
    minResponses: Math.min(rules.procurement.minResponsesToProceed, recorded.freightRecipients),
    deadlinePassed: request.deadlineAt !== null && request.deadlineAt <= now,
    extended: false,
  });
  // Leg by leg (B260): the quote waits until every leg has a price, unless the deadline passed.
  const legsPriced = (comparison?.missing.length ?? 0) === 0;
  const deadlinePassed = request.deadlineAt !== null && request.deadlineAt <= now;
  if (state === 'proceed' && (legsPriced || deadlinePassed) && request.quoteId) {
    // A rate that comes after the draft was made (the "Wait" on the approval): the waiting draft is
    // withdrawn and the quote priced again with every reply (09 scenario 6, 4 of 4 in).
    // A retried job does not withdraw the draft again (a person may have edited it since).
    if (!declined && !recorded.already) await redoWaitingDraft(deps, request.quoteId);
    priced = await priceFromPartnerRates({ ...deps }, { quoteId: request.quoteId });
  }
  return { kind: 'recorded', declined, replied: recorded.replied, recipients: recorded.recipients, priced };
}

/** A supplier's offer kept in rate memory as a bought price (B256), on time or late. */
async function rememberOffer(
  deps: ProcurementDeps,
  input: {
    request: { id: string; lane: Record<string, unknown>; cargo: Record<string, unknown> };
    partnerId: string;
    offer: Offer;
    message: { id: string; receivedAt: Date | null; createdAt: Date; internetMessageId: string | null };
  },
): Promise<void> {
  const { scope } = deps;
  if (!deps.rules.pricing.rateMemory.enabled) return;
  const mode = String(input.request.lane.mode ?? '') as Mode;
  if (!['air', 'sea_fcl', 'sea_lcl', 'road'].includes(mode)) return;
  const containers = Array.isArray(input.request.cargo.containers)
    ? (input.request.cargo.containers as Array<{ type: string }>)
    : [];
  const o = observationOfOffer(input.offer, { mode, containers });
  if (!o) return;
  const observedAt = input.message.receivedAt ?? input.message.createdAt;
  const originCode = (input.request.lane.originCode as string | null) ?? null;
  const destinationCode = (input.request.lane.destinationCode as string | null) ?? null;
  const originText = String(input.request.lane.origin ?? originCode ?? '');
  const destinationText = String(input.request.lane.destination ?? destinationCode ?? '');
  const observedOn = localDateString(observedAt, deps.timeZone);
  const freight = input.offer.lines.find((l) => l.kind === 'freight');
  await rateMemoryRepo.insertObservations(scope, [
    {
      kind: 'bought',
      mode,
      originCode,
      originText,
      destinationCode,
      destinationText,
      viaCode: input.offer.via.code,
      unit: o.unit,
      priceMinor: o.priceMinor,
      currency: o.currency,
      surcharges: o.surcharges,
      minChargeMinor: null,
      transitDays: input.offer.transitDays.value,
      validFrom: observedOn,
      validTo: input.offer.validUntil.value,
      equipment: o.equipment,
      organizationId: input.partnerId,
      carrierId: null,
      observedAt,
      sourceMessageId: input.message.id,
      sourceFileId: null,
      sourceKind: 'partner_reply',
      evidence: { fields: { price: { quote: freight?.source ?? null, confidence: 1 } } },
      confidence: 1,
      dedupeKey: createHash('sha256')
        .update(
          dedupeMaterial({
            tenantId: scope.tenantId,
            kind: 'bought',
            mode,
            originCode,
            originText,
            destinationCode,
            destinationText,
            equipment: o.equipment,
            unit: o.unit,
            priceMinor: o.priceMinor,
            currency: o.currency,
            observedOn,
            sourceRef: input.message.internetMessageId ?? input.message.id,
          }),
        )
        .digest('hex'),
    },
  ]);
}

/**
 * A late reply cheaper than the offer the quote was priced from (B256): while the customer has not
 * accepted and the quote is still valid, the quote shows "Better rate arrived" and sales are told.
 */
async function checkBetterRate(
  deps: ProcurementDeps,
  input: {
    quote: { id: string; number: string; status: string; validUntil: string | null };
    request: { id: string; ref: string };
    responseId: string;
    partnerName: string;
  },
): Promise<void> {
  const { scope } = deps;
  const today = localDateString(deps.now, deps.timeZone);
  if (!['pending_approval', 'sent'].includes(input.quote.status)) return;
  if (input.quote.validUntil && input.quote.validUntil < today) return;
  const fresh = await rateRequestsRepo.requestByIdWithQuote(scope, input.request.id);
  const responses = await rateRequestsRepo.responsesOf(scope, input.request.id);
  const late = responses.find((r) => r.id === input.responseId);
  if (!late) return;
  // Compared within its leg (B260): a late trucker's price is set against the trucker the quote used,
  // never against the sea freight.
  const leg = late.leg ?? 'main';
  const freightLeg = leg === 'main' || leg === 'bundle';
  const chosen = (planOf(fresh?.legs ?? null).chosen ?? {}) as Record<string, string>;
  const usedId = freightLeg
    ? (fresh?.chosenResponseId ??
      responses.find((r) => r.isBest)?.id ??
      fresh?.recommendation?.responseId ??
      null)
    : (chosen[leg] ?? fresh?.recommendation?.legs?.[leg]?.responseId ?? null);
  const used = responses.find((r) => r.id === usedId && (r.leg ?? 'main') === leg);
  if (late.allInMinor === null || !used || used.allInMinor === null) return;
  if (late.allInMinor >= used.allInMinor) return;
  const blocking = (late.flags as Array<{ level?: string }>).some((f) => f.level === 'crit');
  if (blocking) return;
  await rateRequestsRepo.setBetterRate(scope, input.quote.id, input.responseId);
  const tenant = await tenantsRepo.getTenant(scope);
  await tellSales(deps, input.quote.id, {
    title: `Better rate arrived for ${input.quote.number}`,
    body: `${input.partnerName} replied late at ${formatMoney(late.allInMinor, tenant.currency)} all-in, ${formatMoney(used.allInMinor - late.allInMinor, tenant.currency)} below the offer the quote used.`,
  });
  await writeAudit(scope, {
    action: 'quote.better_rate',
    summary: `Better rate arrived for ${input.quote.number}: ${input.partnerName} (${input.request.ref})`,
    subjectType: 'quote',
    subjectId: input.quote.id,
    details: { responseId: input.responseId },
    feed: true,
  });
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
