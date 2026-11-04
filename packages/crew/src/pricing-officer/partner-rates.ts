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
  LEG_LABEL,
  supplierTypeOf,
  type Leg,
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
  containerSizes,
  type ContainerSize,
} from '@marsa/core/freight';
import { currencyExponent, formatMoney } from '@marsa/core/format';
import { locodeName } from '@marsa/core/locodes';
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
  const { scope, now } = deps;
  const open = await rateRequestsRepo.requestForQuote(scope, input.quoteId);
  const before = open ? (await rateRequestsRepo.responsesOf(scope, open.id)).length : 0;
  const outcome = await priceOnce(deps, input);
  if (outcome.kind !== 'drafted' || !open) return outcome;
  // Two replies at once: the other's job found the quote claimed by this one and stopped. Its offer
  // came in after this draft compared, so the draft is made once more with it.
  if ((await rateRequestsRepo.responsesOf(scope, open.id)).length === before) return outcome;
  if (
    !(await approvalsRepo.cancelApproval(
      scope,
      outcome.approvalId,
      'Another supplier replied meanwhile: drafted again',
      now,
    ))
  )
    return outcome;
  await quotesRepo.setQuoteStatus(scope, input.quoteId, { status: 'needs_rates', now });
  return priceOnce(deps, input);
}

async function priceOnce(deps: PricingDeps, input: { quoteId: string }): Promise<PricingOutcome> {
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
    containers?: Array<{ count: number; unit?: string; type?: string }>;
    readyDate?: string;
    incoterm?: string | null;
    assumptions?: string[];
    isHazardous?: boolean;
    temperatureControlled?: boolean;
    special?: { kind: string; label: string } | null;
  };
  const today = localDateString(now, deps.timeZone);
  const readyDate = cargo.readyDate ?? today;
  // The offers on one footing (B252), stored with their flags; a person's pick wins over the
  // recommendation, and the next usable offer from another supplier becomes option B.
  const compared = await compareRequest(deps, request.id);
  const fresh = await rateRequestsRepo.requestByIdWithQuote(scope, request.id);
  // Leg by leg (B260): the freight leg (main, or all-in from an agent) gives the options; every other leg
  // adds its best offer, or the company's own tariff, to each.
  const freightLeg = compared?.perLeg.find((x) => x.leg.key === 'main' || x.leg.key === 'bundle') ?? null;
  const usableOf = (rows: Array<{ allInMinor: number | null; flags: Array<{ level: string }> }>) =>
    rows.filter((r) => r.allInMinor !== null && !r.flags.some((f) => f.level === 'crit'));
  const usable = usableOf(freightLeg?.result?.rows ?? compared?.rows ?? []) as NonNullable<
    typeof compared
  >['rows'];
  const chosenId = fresh?.chosenResponseId ?? compared?.recommendedId ?? null;
  const first = usable.find((r) => r.id === chosenId) ?? usable[0] ?? null;
  if (!compared || !first) {
    const missingFx = (compared?.rows ?? [])
      .flatMap((r) => r.flags)
      .find((f) => f.code === 'no_exchange_rate');
    const reason = missingFx ? missingFx.text : 'No usable supplier rate';
    await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'draft', handedToPersonReason: reason, now });
    return { kind: 'handed_to_person', quoteId: quote.id, reason };
  }
  const compareQty = {
    chargeableKg: Number(quote.chargeableWeightKg ?? cargo.grossWeightKg ?? 0),
    volumeCbm: cargo.volumeCbm ?? 0,
    containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
    sizes: containerSizes((cargo.containers ?? []).map((c) => ({ type: c.type ?? '', count: c.count }))),
    currency: tenant.currency,
    fx: rules.invoices.fx,
  };
  const second = usable.find((r) => r !== first && r.supplierName !== first.supplierName) ?? null;
  const chosenByLeg = (compared.plan.chosen ?? {}) as Record<string, string>;
  const typeOf = new Map(
    (await rateRequestsRepo.supplierCandidates(scope)).map((c) => [c.name, supplierTypeOf(c.tags, c.kind)]),
  );
  const extraLines: CostLine[] = [];
  const extraValid: string[] = [];
  for (const x of compared.perLeg) {
    if (x === freightLeg) continue;
    const label = LEG_LABEL[x.leg.key as Leg] ?? 'Leg';
    if (x.leg.source === 'own_tariff' && x.leg.own) {
      if (x.ownMinor === null) {
        const reason = `No exchange rate for ${x.leg.own.currency}: add it in Settings › Invoices`;
        await quotesRepo.setQuoteStatus(scope, quote.id, {
          status: 'draft',
          handedToPersonReason: reason,
          now,
        });
        return { kind: 'handed_to_person', quoteId: quote.id, reason };
      }
      extraLines.push({
        code: `OWN_${x.leg.key.toUpperCase()}`,
        label: x.leg.own.label,
        basis:
          x.leg.own.basis === 'per_container'
            ? `${Math.max(1, compareQty.containers)} × ${formatMoney(x.leg.own.amountMinor, x.leg.own.currency)}`
            : formatMoney(x.leg.own.amountMinor, x.leg.own.currency),
        costMinor: x.ownMinor,
        vatCategory: x.leg.own.vatCategory ?? 'zero',
      });
      continue;
    }
    const rows = usableOf(x.result?.rows ?? []) as NonNullable<typeof compared>['rows'];
    const pick = rows.find((r) => r.id === (chosenByLeg[x.leg.key] ?? x.result?.recommendedId)) ?? rows[0];
    if (!pick) {
      const reason = `No price yet for ${label.toLowerCase()}: price that leg by hand`;
      await quotesRepo.setQuoteStatus(scope, quote.id, {
        status: 'draft',
        handedToPersonReason: reason,
        now,
      });
      return { kind: 'handed_to_person', quoteId: quote.id, reason };
    }
    extraLines.push(
      ...offerCostLines(pick, compareQty).map((l) => ({ ...l, label: `${label}: ${l.label}` })),
    );
    if (pick.offer.validUntil.value) extraValid.push(pick.offer.validUntil.value);
  }
  const legsValidTo = extraValid.sort()[0] ?? '9999-12-31';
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
    const lane = { mode: quote.mode, originCode: quote.originCode, destinationCode: quote.destinationCode };
    const localFor = (localCharges: typeof charges) =>
      localChargeLines(lane.mode, {
        mode: lane.mode,
        direction: quote.direction ?? 'export',
        originCode: lane.originCode,
        destinationCode: lane.destinationCode,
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
        localCharges,
      });
    // Our own local charges only at the end the supplier did not price (B258): their THC and documents
    // there otherwise, so nothing is charged twice; "local charges included" covers both ends.
    options = picked.map((r, i) => {
      const covers = (kind: 'origin_charge' | 'destination_charge') =>
        r.offer.localChargesIncluded || r.offer.lines.some((l) => l.kind === kind);
      const ours = charges.filter(
        (c) =>
          !(c.locationCode === quote.originCode && covers('origin_charge')) &&
          !(c.locationCode === quote.destinationCode && covers('destination_charge')),
      );
      const priced = applyMargin(
        [...offerCostLines(r, compareQty), ...extraLines, ...localFor(ours)],
        rule,
        rules.pricing.roundSellTo,
        10 ** currencyExponent(tenant.currency),
        floor,
      );
      const id = String.fromCharCode(65 + i);
      const transit = r.offer.transitDays.value;
      const via = r.offer.via.value;
      // A shipping line or airline is named to the customer, as is usual; an NVOCC or agent never (B261).
      const named = ['carrier', 'airline'].includes(typeOf.get(r.supplierName) ?? 'agent');
      const what = named ? r.supplierName : quote.mode === 'air' ? 'Air freight' : 'Sea freight';
      return {
        id,
        label: `Option ${id} · ${what}${transit ? `, ${transit} days` : ''}`,
        routing: via
          ? `via ${via}`
          : named
            ? r.supplierName
            : `${locodeName(quote.originCode) ?? quote.originName ?? quote.originCode} → ${locodeName(quote.destinationCode) ?? quote.destinationName ?? quote.destinationCode}`,
        transitDays: transit,
        carrier: r.supplierName,
        currency: tenant.currency,
        costMinor: priced.costMinor,
        totalMinor: priced.totalMinor,
        marginMinor: priced.marginMinor,
        markupPercent: markupPercent(priced.marginMinor, priced.costMinor),
        lines: priced.lines,
        rateRefs: [],
        rateValidTo: [r.offer.validUntil.value ?? '9999-12-31', legsValidTo].sort()[0]!,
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
  } ${first.supplierName} at ${formatMoney(first.allInMinor!, tenant.currency)} all-in${
    compared.plan.legs.length > 1 && compared.totalMinor !== null
      ? ` · job ${formatMoney(compared.totalMinor, tenant.currency)} over ${compared.plan.legs.length} legs`
      : ''
  }`;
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
    isHazardous: cargo.isHazardous === true,
    specialHandling: cargo.temperatureControlled === true || Boolean(cargo.special),
    pricedBySuppliers: cargo.special?.label ?? (cargo.isHazardous ? 'Hazardous cargo' : null),
    chargeableFormula: ratesLine,
    floorPercent: floor,
    customerName: customer?.name ?? null,
  });
  const language = draftLanguage(rules, customer?.preferredLanguage);
  // A "Better rate arrived" banner was about the draft this one replaces.
  if (quote.betterRateResponseId) await rateRequestsRepo.setBetterRate(scope, quote.id, null);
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
  q: {
    chargeableKg: number;
    volumeCbm: number;
    containers: number;
    sizes?: Record<ContainerSize, number>;
    currency: string;
    fx: FxTable;
  },
): CostLine[] {
  return r.offer.lines.flatMap((l) => {
    const qty = basisQuantity(l.basis, q, l.size);
    if (qty === null) return [];
    const cost = convertMinor(Math.round(l.amountMinor * qty), l.currency, q.currency, q.fx);
    if (cost === null) return [];
    const each = formatMoney(l.amountMinor, l.currency);
    return [
      {
        code: LINE_CODE[l.kind],
        // The customer's reply shows the labels, never who the supplier is: their name is in the basis,
        // which only the people approving see (B261).
        label: l.name,
        basis: `${qty === 1 ? each : `${qty} × ${each}`} · ${r.supplierName}`,
        costMinor: cost,
        // International transport and its related services are zero-rated (03 §VAT).
        vatCategory: 'zero' as const,
      },
    ];
  });
}
