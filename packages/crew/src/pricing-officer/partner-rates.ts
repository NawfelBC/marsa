import { rateMemoryOf } from '@marsa/core/approval-kinds';
import { draftLanguage } from '@marsa/core/drafts';
import {
  applyMargin,
  basisQuantity,
  convertMinor,
  eastCoastRouting,
  type FxTable,
  type Offer,
  type OfferLineKind,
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
import { compareRequest } from '../procurement-officer/compare';
import { dayText, proposeQuote, type PricingDeps, type PricingOutcome } from './price-quote';

// The Pricing Officer completes a quote from supplier offers (02 §3.7 step 7, B252): the offer a person
// picked, else the recommended one, is option A and the next usable offer option B, each line of the
// supplier's offer a cost line, with the customer's margin rule; the approval says how many suppliers
// answered and why that offer ("5 of 7 in · recommended Blue Anchor at AED 9,045 all-in").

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
  // The offers on one footing (B252), stored with their flags; a person's pick wins over the
  // recommendation, and the next usable offer from another supplier becomes option B.
  const compared = await compareRequest(deps, request.id);
  const fresh = await rateRequestsRepo.requestByIdWithQuote(scope, request.id);
  const usable = (compared?.rows ?? []).filter(
    (r) => r.allInMinor !== null && !r.flags.some((f) => f.level === 'crit'),
  );
  const chosenId = fresh?.chosenResponseId ?? compared?.recommendedId ?? null;
  const first = usable.find((r) => r.id === chosenId) ?? usable[0] ?? null;
  if (!compared || !first) {
    const missingFx = (compared?.rows ?? []).flatMap((r) => r.flags).find((f) => f.code === 'no_exchange_rate');
    const reason = missingFx ? missingFx.text : 'No usable supplier rate';
    await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'draft', handedToPersonReason: reason, now });
    return { kind: 'handed_to_person', quoteId: quote.id, reason };
  }
  const compareQty = {
    chargeableKg: Number(quote.chargeableWeightKg ?? cargo.grossWeightKg ?? 0),
    volumeCbm: cargo.volumeCbm ?? 0,
    containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
    currency: tenant.currency,
    fx: rules.invoices.fx,
  };
  const second = usable.find((r) => r !== first && r.supplierName !== first.supplierName) ?? null;
  const picked = [first, ...(second ? [second] : [])];
  await rateRequestsRepo.markBest(scope, request.id, first.id);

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
    // Our own local charges only where the supplier stated none (B258): their THC and documents
    // otherwise, so nothing is charged twice.
    options = picked.map((r, i) => {
      const supplierLocal =
        r.offer.localChargesIncluded ||
        r.offer.lines.some((l) => l.kind === 'origin_charge' || l.kind === 'destination_charge');
      const priced = applyMargin(
        [...offerCostLines(r, compareQty), ...(supplierLocal ? [] : local)],
        rule,
        rules.pricing.roundSellTo,
        10 ** currencyExponent(tenant.currency),
        floor,
      );
      const id = String.fromCharCode(65 + i);
      const transit = r.offer.transitDays.value;
      const via = r.offer.via.value;
      return {
        id,
        label: `Option ${id} · ${r.supplierName}${transit ? `, ${transit} days` : ''}`,
        routing: via ? `via ${via}` : r.supplierName,
        transitDays: transit,
        carrier: r.supplierName,
        currency: tenant.currency,
        costMinor: priced.costMinor,
        totalMinor: priced.totalMinor,
        marginMinor: priced.marginMinor,
        markupPercent: markupPercent(priced.marginMinor, priced.costMinor),
        lines: priced.lines,
        rateRefs: [],
        rateValidTo: r.offer.validUntil.value ?? '9999-12-31',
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
  const ratesIn = request.recipients.filter((r) => r.status === 'replied').length;
  const ratesLine = `Supplier rates: ${ratesIn} of ${request.recipients.length} in · ${
    first.id === chosenId && fresh?.chosenResponseId ? 'picked' : 'recommended'
  } ${first.supplierName} at ${formatMoney(first.allInMinor!, tenant.currency)} all-in`;
  // What the price rests on, in plain words for the reply (B255): the supplier's routing, their
  // exclusions, and the company's pass-through clause.
  const east = eastCoastRouting(first.offer);
  const offerNotes = [
    ...(east ? [`Routed via ${east}, with a trucking leg.`] : []),
    ...first.offer.exclusions.map((x) => `${x.replace(/\.$/, '')}.`),
    ...(rules.procurement.surchargeClause ? [rules.procurement.surchargeClause] : []),
  ];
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
    assumptions: [...(cargo.assumptions ?? []), ...offerNotes],
    evidence: {
      promptKey: 'rates.parse_reply',
      ratesIn,
      ratesRequested: request.recipients.length,
      bestPartnerRate: {
        amountMinor: first.allInMinor!,
        currency: tenant.currency,
        partner: first.supplierName,
      },
      recommendation: compared.reason,
      offerFlags: first.flags.map((f) => f.text),
      rateRequestRef: request.ref,
    },
    confidence: null,
    fallbackAiCallId: null,
  });
}

const LINE_CODE: Record<OfferLineKind, string> = {
  freight: 'FREIGHT',
  surcharge: 'SURCHARGE',
  origin_charge: 'ORIGIN',
  destination_charge: 'DEST',
  other: 'OTHER',
};

/** An offer's lines as cost lines in the company currency, each with its basis as the supplier gave it. */
function offerCostLines(
  r: { supplierName: string; offer: Offer },
  q: { chargeableKg: number; volumeCbm: number; containers: number; currency: string; fx: FxTable },
): CostLine[] {
  return r.offer.lines.flatMap((l) => {
    const qty = basisQuantity(l.basis, q);
    if (qty === null) return [];
    const cost = convertMinor(Math.round(l.amountMinor * qty), l.currency, q.currency, q.fx);
    if (cost === null) return [];
    const each = formatMoney(l.amountMinor, l.currency);
    return [
      {
        code: LINE_CODE[l.kind],
        label: l.kind === 'freight' ? `${l.name} (${r.supplierName})` : l.name,
        basis: qty === 1 ? each : `${qty} × ${each}`,
        costMinor: cost,
        // International transport and its related services are zero-rated (03 §VAT).
        vatCategory: 'zero' as const,
      },
    ];
  });
}
