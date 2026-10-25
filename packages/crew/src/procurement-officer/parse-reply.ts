import { callAi } from '@marsa/ai';
import { procurementState } from '@marsa/core/freight';
import { currencyExponent } from '@marsa/core/format';
import { inboxRepo, rateRequestsRepo, writeAudit } from '@marsa/db';
import { priceFromPartnerRates } from '../pricing-officer/partner-rates';
import type { PricingOutcome } from '../pricing-officer/price-quote';
import type { ProcurementDeps } from './request-rates';

// A partner's reply (02 §3.7 steps 5–7): found by the `[RR-<n>]` reference and the sender's organisation
// (a colleague forwarding it still counts), read by the AI (`rates.parse_reply`), stored with amounts in
// minor units, and once enough partners answered the Pricing Officer completes the quote. Out-of-office
// replies are ignored and the deadline stands.

export type ParseReplyOutcome =
  | { kind: 'not_found' | 'unknown_partner' | 'out_of_office' | 'unreadable' }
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
      attachmentsText: null,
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
    totalMinor: minor(p.total.value, currency),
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
  let priced: PricingOutcome | null = null;
  const state = procurementState({
    replied: recorded.replied,
    minResponses: Math.min(rules.procurement.minResponsesToProceed, recorded.recipients),
    deadlinePassed: request.deadlineAt !== null && request.deadlineAt <= now,
    extended: false,
  });
  if (state === 'proceed' && request.quoteId) {
    priced = await priceFromPartnerRates({ ...deps }, { quoteId: request.quoteId });
  }
  return { kind: 'recorded', declined, replied: recorded.replied, recipients: recorded.recipients, priced };
}
