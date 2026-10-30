import { rateMemoryOf } from '@marsa/core/approval-kinds';
import { draftLanguage } from '@marsa/core/drafts';
import {
  applyMargin,
  compareReplies,
  containerSizeKey,
  localChargeLines,
  floorFor,
  marginRuleFor,
  markupPercent,
  PricingError,
  quoteChecks,
  quoteValidUntil,
  type CostLine,
  type QuoteOption,
} from '@marsa/core/freight';
import { currencyExponent, formatMoney } from '@marsa/core/format';
import { localDateString } from '@marsa/core/time';
import {
  approvalsRepo,
  inboxRepo,
  organizationsRepo,
  pricingRepo,
  quotesRepo,
  rateRequestsRepo,
  tenantsRepo,
} from '@marsa/db';
import { dayText, proposeQuote, type PricingDeps, type PricingOutcome } from './price-quote';

// The Pricing Officer completes a quote from partner replies (02 §3.7 step 7): the best reply and the
// second best become options A and B, with our local charges and the customer's margin rule, and the
// approval says how many partners answered ("3 of 4 partner rates in · best USD 2,840").

export async function priceFromPartnerRates(
  deps: PricingDeps,
  input: { quoteId: string },
): Promise<PricingOutcome> {
  const { scope, rules, now } = deps;
  const quote = await quotesRepo.getQuoteDetail(scope, input.quoteId);
  if (!quote || !quote.mode || !quote.originCode || !quote.destinationCode)
    return { kind: 'not_found', quoteId: input.quoteId };
  // "Ask partners for fresh rates" on a quote priced from rate memory (02 §3.6b): its draft waited for
  // them; now that they answered, it is withdrawn and the quote priced again from their rates.
  if (quote.status === 'pending_approval') {
    const pending = await approvalsRepo.pendingForSubject(scope, {
      subjectType: 'quote',
      subjectId: quote.id,
      kind: 'send_quote',
    });
    if (pending && rateMemoryOf(pending.payload)) {
      await approvalsRepo.cancelApproval(scope, pending.id, 'Replaced by fresh partner rates', now);
      await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'needs_rates', now });
      quote.status = 'needs_rates';
    }
  }
  if (!['needs_rates', 'draft', 'pricing'].includes(quote.status))
    return { kind: 'exists', quoteId: quote.id };
  const request = await rateRequestsRepo.requestByRef(
    scope,
    (await rateRequestsRepo.requestForQuote(scope, quote.id))?.ref ?? '',
  );
  const message = quote.requestMessageId
    ? await inboxRepo.getForProcessing(scope, quote.requestMessageId)
    : null;
  if (!request || !message) return { kind: 'not_found', quoteId: quote.id };
  // The reply job and the deadline job may both get here: only the one that claims the quote prices it.
  if (!(await quotesRepo.claimForPricing(scope, quote.id, now))) return { kind: 'exists', quoteId: quote.id };
  const tenant = await tenantsRepo.getTenant(scope);
  const cargo = quote.cargo as {
    grossWeightKg?: number;
    volumeCbm?: number;
    containers?: Array<{ count: number; unit?: string }>;
    readyDate?: string;
    incoterm?: string | null;
    assumptions?: string[];
  };
  const today = localDateString(now, deps.timeZone);
  const readyDate = cargo.readyDate ?? today;
  const responses = await rateRequestsRepo.responsesOf(scope, request.id);
  const compared = compareReplies(
    responses.map((r) => ({
      partnerId: r.partnerId,
      partnerName: r.partnerName,
      totalMinor: r.totalMinor,
      currency: r.currency,
      lines:
        (r.priceLines as Array<{
          description: string;
          amountMinor: number;
          currency: string;
          basis: string;
        }>) ?? [],
      transitDays: r.transitDays,
      validUntil: r.validUntil,
      receivedAt: r.createdAt,
    })),
    {
      fx: rules.invoices.fx,
      currency: tenant.currency,
      chargeableKg: Number(quote.chargeableWeightKg ?? cargo.grossWeightKg ?? 0),
      volumeCbm: cargo.volumeCbm ?? 0,
      containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
      readyDate,
    },
  );
  if (compared.ranked.length === 0) {
    const reason = compared.missingRates.length
      ? `No exchange rate for ${compared.missingRates.join(', ')}: add it in Settings › Invoices`
      : 'No usable partner rate';
    await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'draft', handedToPersonReason: reason, now });
    return { kind: 'handed_to_person', quoteId: quote.id, reason };
  }
  await rateRequestsRepo.markBest(
    scope,
    request.id,
    responses.find((r) => r.partnerId === compared.ranked[0]!.partnerId)?.id ?? null,
  );

  const customer = quote.customerId ? await organizationsRepo.getOrganization(scope, quote.customerId) : null;
  const marginRules = await pricingRepo.marginRulesOf(scope);
  const rule = marginRuleFor(marginRules, {
    mode: quote.mode,
    customerId: customer?.id ?? null,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
  }) ?? {
    markupType: 'percent' as const,
    markupValue: rules.pricing.defaultMarkupPercent,
    minMarginMinor: null,
  };
  const charges = await pricingRepo.localChargesAt(scope, {
    mode: quote.mode,
    locations: [quote.originCode, quote.destinationCode],
  });
  const floor = floorFor(
    marginRules,
    {
      mode: quote.mode,
      customerId: customer?.id ?? null,
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
    },
    rules.pricing.minimumMarginPercent,
  );
  // By sea per-kg local charges are on the gross kg (B150); no weight, no per-kg charge.
  const kg =
    quote.chargeableWeightKg !== null
      ? Number(quote.chargeableWeightKg)
      : quote.mode === 'sea_fcl' || quote.mode === 'sea_lcl'
        ? (cargo.grossWeightKg ?? null)
        : null;
  let options: QuoteOption[];
  try {
    const local = localChargeLines(quote.mode, {
      mode: quote.mode,
      direction: quote.direction ?? 'export',
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
      incoterm: cargo.incoterm ?? null,
      customerId: customer?.id ?? null,
      chargeableQty: Number(quote.chargeableWeightKg ?? cargo.grossWeightKg ?? 1),
      chargeableKg: kg,
      containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
      containerSizes: (cargo.containers ?? []).flatMap((c) => {
        const size = c.unit ? containerSizeKey(c.unit) : null;
        return size ? [{ size, count: c.count }] : [];
      }),
      volumeCbm: cargo.volumeCbm ?? 0,
      currency: tenant.currency,
      fx: rules.invoices.fx,
      localCharges: charges,
    });
    options = compared.ranked.slice(0, 2).map((r, i) => {
      const partnerLine: CostLine = {
        code: 'PARTNER',
        label: `Delivery by ${r.partnerName}`,
        basis:
          r.totalMinor !== null && r.currency
            ? formatMoney(r.totalMinor, r.currency)
            : 'per the partner’s rates',
        costMinor: r.comparableMinor,
        vatCategory: 'zero',
      };
      const priced = applyMargin(
        [partnerLine, ...local],
        rule,
        rules.pricing.roundSellTo,
        10 ** currencyExponent(tenant.currency),
        floor,
      );
      const id = String.fromCharCode(65 + i);
      return {
        id,
        label: `Option ${id} · ${r.partnerName}${r.transitDays ? `, ${r.transitDays} days` : ''}`,
        routing: r.partnerName,
        transitDays: r.transitDays,
        carrier: r.partnerName,
        currency: tenant.currency,
        costMinor: priced.costMinor,
        totalMinor: priced.totalMinor,
        marginMinor: priced.marginMinor,
        markupPercent: markupPercent(priced.marginMinor, priced.costMinor),
        lines: priced.lines,
        rateRefs: [],
        rateValidTo: r.validUntil ?? '9999-12-31',
        pivot: false,
        recommended: i === 0,
      };
    });
  } catch (error) {
    if (error instanceof PricingError) {
      await quotesRepo.setQuoteStatus(scope, quote.id, {
        status: 'draft',
        handedToPersonReason: error.message,
        now,
      });
      return { kind: 'handed_to_person', quoteId: quote.id, reason: error.message };
    }
    throw error;
  }
  const validUntil = quoteValidUntil(today, rules.pricing.quoteValidityDays, options);
  const best = compared.ranked[0]!;
  const ratesIn = request.recipients.filter((r) => r.status === 'replied').length;
  const ratesLine = `Partner rates: ${ratesIn} of ${request.recipients.length} in · best ${
    best.totalMinor !== null && best.currency
      ? formatMoney(best.totalMinor, best.currency)
      : formatMoney(best.comparableMinor, tenant.currency)
  } (${best.partnerName})`;
  const checks = quoteChecks({
    readyDate,
    validUntil,
    options,
    isHazardous: false,
    specialHandling: false,
    chargeableFormula: ratesLine,
    floorPercent: floor,
    customerName: customer?.name ?? null,
  });
  const language = draftLanguage(rules, customer?.preferredLanguage);
  return proposeQuote(deps, {
    quote: { id: quote.id, number: quote.number },
    message,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    language,
    tenantName: tenant.name,
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    summary: `${quote.originName ?? quote.originCode} → ${quote.destinationName ?? quote.destinationCode}, ready ${dayText(readyDate)}`,
    options,
    validUntil,
    checks,
    chargeable: {
      formula: ratesLine,
      chargeableKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
    },
    assumptions: cargo.assumptions ?? [],
    evidence: {
      promptKey: 'rates.parse_reply',
      ratesIn,
      ratesRequested: request.recipients.length,
      bestPartnerRate:
        best.totalMinor !== null
          ? { amountMinor: best.totalMinor, currency: best.currency, partner: best.partnerName }
          : null,
      rateRequestRef: request.ref,
    },
    confidence: null,
    fallbackAiCallId: null,
  });
}
