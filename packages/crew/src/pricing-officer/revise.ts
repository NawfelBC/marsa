import {
  floorFor,
  marginRuleFor,
  marginRulesIn,
  quoteChecks,
  reviseToFloor,
  type QuoteOption,
} from '@marsa/core/freight';
import { formatMoney } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { localDateString } from '@marsa/core/time';
import { inboxRepo, pricingRepo, quotesRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { proposeApproval } from '../shared/propose';
import { proposeQuote, type PricingDeps } from './price-quote';

// "Can you do better?" (02 §3.6 edge case 11, §3.8 negotiating): code looks for room above the margin
// floor. With room, the options are priced again at the floor as a revision of the quote, drafted like
// any quote for approval (a person sees the margin it gives up). Without room, a polite hold in code's
// words. Costs never change and the AI never sets a price.

export type RevisionOutcome =
  | { kind: 'not_found' }
  | { kind: 'revised'; quoteId: string; approvalId: string }
  | { kind: 'hold'; approvalId: string };

export async function reviseQuote(
  deps: PricingDeps,
  input: { quoteId: string; messageId: string },
): Promise<RevisionOutcome> {
  const { scope, rules, now } = deps;
  const [quote, message] = await Promise.all([
    quotesRepo.getQuoteDetail(scope, input.quoteId),
    inboxRepo.getForProcessing(scope, input.messageId),
  ]);
  if (!quote || !message || !quote.mode || !quote.originCode || !quote.destinationCode)
    return { kind: 'not_found' };
  // One revision at a time: the job retried, or the customer wrote again while it waits for approval.
  const open = await quotesRepo.openRevisionOf(scope, quote.id);
  if (open)
    return open.approvalId
      ? { kind: 'revised', quoteId: open.id, approvalId: open.approvalId }
      : { kind: 'not_found' };
  const options = quote.options as unknown as QuoteOption[];
  const marginRules = await pricingRepo.marginRulesOf(scope);
  const floor = floorFor(
    marginRules,
    {
      mode: quote.mode,
      customerId: quote.customerId,
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
    },
    rules.pricing.minimumMarginPercent,
  );
  const tenant = await tenantsRepo.getTenant(scope);
  // The rule's minimum margin (in the tenant's currency) holds for a revision as for the first price.
  const rule = marginRuleFor(
    marginRulesIn(marginRules, tenant.currency, quote.currency ?? tenant.currency, rules.invoices.fx),
    {
      mode: quote.mode,
      customerId: quote.customerId,
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
    },
  );
  const revised = options.flatMap((o) => {
    const r = Array.isArray(o.lines)
      ? reviseToFloor(o, floor, rules.pricing.roundSellTo, rule?.minMarginMinor ?? null)
      : null;
    return r ? [r] : [];
  });
  const customer = quote.customerName ? displayOrganizationName(quote.customerName) : 'Customer';
  const language = message.language === 'ar' ? 'ar' : 'en';

  if (revised.length === 0)
    return hold(deps, { quote, message, customer, language, tenantName: tenant.name, options });

  const child = await quotesRepo.createQuote(scope, {
    customerId: quote.customerId,
    contactId: quote.contactId,
    requestMessageId: message.id,
    requestReceivedAt: message.receivedAt,
    shipmentId: quote.shipmentId,
    sourceChannel: quote.sourceChannel,
    currency: quote.currency ?? tenant.currency,
    parentQuoteId: quote.id,
    now,
  });
  await quotesRepo.saveQuoteRequest(scope, child.id, {
    mode: quote.mode,
    direction: quote.direction,
    originCode: quote.originCode,
    originName: quote.originName,
    destinationCode: quote.destinationCode,
    destinationName: quote.destinationName,
    cargo: quote.cargo as Record<string, unknown>,
    extractedEvidence: {},
    chargeableWeightKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
    status: 'pricing',
    now,
  });
  // The recommended option stays recommended when it could be revised, else the cheapest.
  const recommendedId = options.find((o) => o.recommended)?.id;
  const withPick = revised.map((o) => ({
    ...o,
    recommended: revised.some((r) => r.id === recommendedId)
      ? o.id === recommendedId
      : o.totalMinor === Math.min(...revised.map((r) => r.totalMinor)),
  }));
  const validUntil = quote.validUntil ?? withPick[0]!.rateValidTo;
  const before = options.find((o) => o.id === withPick[0]!.id) ?? options[0]!;
  const outcome = await proposeQuote(deps, {
    quote: child,
    message,
    customer: quote.customerId ? { id: quote.customerId, name: customer } : null,
    language,
    tenantName: tenant.name,
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    summary: `Revised ${quote.number} at the customer's request: ${quote.originName ?? quote.originCode} to ${quote.destinationName ?? quote.destinationCode}`,
    options: withPick,
    validUntil,
    checks: quoteChecks({
      // Rates must still be valid on the cargo's ready date (or today when it was not given).
      readyDate:
        typeof (quote.cargo as Record<string, unknown>).readyDate === 'string'
          ? ((quote.cargo as Record<string, unknown>).readyDate as string)
          : localDateString(now, deps.timeZone),
      validUntil,
      options: withPick,
      isHazardous: false,
      specialHandling: false,
      chargeableFormula: '',
      floorPercent: floor,
      customerName: quote.customerName,
      payloadWarning: null,
    }),
    chargeable: {
      formula: '',
      chargeableKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
    },
    assumptions: [`Margin lowered to the ${floor}% floor at the customer's request`],
    evidence: {
      revisionOf: quote.number,
      markupBefore: before.markupPercent,
      markupAfter: withPick[0]!.markupPercent,
      totalBefore: formatMoney(before.totalMinor, before.currency),
    },
    confidence: null,
    fallbackAiCallId: null,
  });
  if (outcome.kind !== 'drafted') return { kind: 'not_found' };
  await writeAudit(scope, {
    action: 'quote.revised',
    summary: `Pricing Officer revised ${quote.number} as ${child.number} at the ${floor}% margin floor`,
    subjectType: 'quote',
    subjectId: child.id,
    details: { parent: quote.number },
    feed: true,
  });
  return { kind: 'revised', quoteId: child.id, approvalId: outcome.approvalId };
}

/** No room above the floor: a polite hold in the quote's thread, in code's words, for a person to send. */
async function hold(
  deps: PricingDeps,
  p: {
    quote: NonNullable<Awaited<ReturnType<typeof quotesRepo.getQuoteDetail>>>;
    message: NonNullable<Awaited<ReturnType<typeof inboxRepo.getForProcessing>>>;
    customer: string;
    language: 'en' | 'ar';
    tenantName: string;
    options: QuoteOption[];
  },
): Promise<RevisionOutcome> {
  const { scope, rules, now } = deps;
  const best = [...p.options].sort((a, b) => a.totalMinor - b.totalMinor)[0];
  const price = best ? formatMoney(best.totalMinor, best.currency) : null;
  const name = p.message.fromName ?? `${p.customer} team`;
  const body =
    p.language === 'ar'
      ? [
          `${name} المحترم،`,
          '',
          `شكراً لعودتكم إلينا بخصوص ${p.quote.number}. راجعنا الأسعار مرة أخرى${price ? `، و${price} هو أفضل سعر لدينا حالياً` : ''}. إذا تغيّر الموعد أو الكمية يسعدنا مراجعة العرض.`,
          '',
          p.tenantName,
        ].join('\n')
      : [
          `Dear ${name},`,
          '',
          `Thank you for coming back to us on ${p.quote.number}. We have checked our rates again${price ? ` and ${price} is already our best price for this shipment` : ''}. If the dates or the volume change, we will gladly look at it again.`,
          '',
          'Best regards,',
          p.tenantName,
        ].join('\n');
  const message =
    p.message.channel === 'whatsapp'
      ? {
          channel: 'whatsapp' as const,
          to: p.message.fromAddress ?? '',
          contactId: p.message.contactId,
          body,
          language: p.language,
        }
      : {
          channel: 'email' as const,
          fromMailboxId: p.message.mailboxId,
          to: [
            { email: p.message.fromAddress ?? '', name: p.message.fromName, contactId: p.message.contactId },
          ],
          subject: `Re: ${p.message.subject ?? p.quote.number}`,
          body,
          language: p.language,
          inReplyToMessageId: p.message.id,
        };
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'pricing_officer',
      kind: p.message.channel === 'whatsapp' ? 'send_whatsapp' : 'send_email',
      title: `${p.customer} asks for a better price on ${p.quote.number}: already at the floor`,
      summary: price ? `Best price ${price}` : p.quote.number,
      payload: { message },
      evidence: {
        quoteNumber: p.quote.number,
        reason: 'At the margin floor: no lower price without a person',
      },
      subjectType: 'quote',
      subjectId: p.quote.id,
      organizationId: p.quote.customerId,
      idempotencyKey: `quote_hold:${p.message.id}`,
      auditSummary: `Pricing Officer drafted a polite hold for ${p.quote.number}`,
    },
  );
  return { kind: 'hold', approvalId: result.id };
}
