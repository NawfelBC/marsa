import type { Mode } from '@marsa/core/enums';
import {
  combineLegs,
  compareOffers,
  convertMinor,
  type FxTable,
  type LegPlan,
  type OwnTariffItem,
  containerSizes,
} from '@marsa/core/freight';
import type { Rules } from '@marsa/core/rules';
import { addDays, localDateString } from '@marsa/core/time';
import { quotesRepo, rateMemoryRepo, rateRequestsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import { offerOfResponse } from './offer';

// The offers of one rate request compared (02 §3.7 step 6, B252, B260): leg by leg, each supplier's latest
// offer totalled all-in in the company currency, flagged, one recommended per leg, and the job's combined
// total with the legs still without a price. Stored, so the quote page, the approval and the Pricing
// Officer read the same comparison.

type CompareDeps = { scope: TenantDb; rules: Rules; now: Date; timeZone: string };

/** Every offer of a request compared again (B252): totals, flags and the recommendation stored. */
export async function compareRequest(
  deps: CompareDeps,
  rateRequestId: string,
  options: { keepRecommendation?: boolean } = {},
) {
  const { scope, rules } = deps;
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, rateRequestId);
  if (!request) return null;
  const quote = request.quoteId ? await quotesRepo.getQuoteDetail(scope, request.quoteId) : null;
  const tenant = await tenantsRepo.getTenant(scope);
  const cargo = (quote?.cargo ?? request.cargo) as {
    grossWeightKg?: number;
    volumeCbm?: number;
    containers?: Array<{ count: number; type?: string }>;
    readyDate?: string;
  };
  const today = localDateString(deps.now, deps.timeZone);
  const responses = (await rateRequestsRepo.responsesOf(scope, rateRequestId)).flatMap((r) => {
    const offer = offerOfResponse(r);
    return offer ? [{ ...r, offer }] : [];
  });
  // The latest offer of each supplier counts; earlier ones stay as history (02 §3.7 edge cases).
  const latest = new Map<string, (typeof responses)[number]>();
  for (const r of responses) latest.set(r.partnerId, r);
  // Rate memory from before this request: its own replies are in memory too (B256), not a yardstick.
  const memory =
    quote?.mode && quote.originCode && quote.destinationCode
      ? await memoryAllIn(deps, quote, request.createdAt)
      : null;
  const plan = planOf(request.legs);
  const qty = {
    chargeableKg: Number(quote?.chargeableWeightKg ?? cargo.grossWeightKg ?? 0),
    volumeCbm: cargo.volumeCbm ?? 0,
    containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
    sizes: containerSizes((cargo.containers ?? []).map((c) => ({ type: c.type ?? '', count: c.count }))),
  };
  const base = {
    fx: rules.invoices.fx,
    currency: tenant.currency,
    mode: quote?.mode ?? String(request.lane.mode ?? 'sea_fcl'),
    ...qty,
    readyDate: cargo.readyDate ?? today,
    quoteValidUntil: addDays(today, rules.pricing.quoteValidityDays),
  };
  // Each leg compared on its own (B260); the freight leg also against rate memory.
  const perLeg = plan.legs.map((leg) => {
    if (leg.source === 'own_tariff')
      return { leg, result: null, ownMinor: ownTariffCost(leg.own, qty, base) };
    const offers = [...latest.values()].filter((r) => (r.leg ?? 'main') === leg.key);
    const freight = leg.key === 'main' || leg.key === 'bundle';
    const result = compareOffers(
      offers.map((r) => ({ id: r.id, supplierName: r.partnerName, offer: r.offer, receivedAt: r.createdAt })),
      { ...base, leg: leg.key, memoryMinor: freight ? memory : null },
    );
    return { leg, result, ownMinor: null };
  });
  const chosen = (plan.chosen ?? {}) as Record<string, string>;
  const bestOf = (x: (typeof perLeg)[number]) => {
    if (!x.result) return x.ownMinor;
    const id =
      chosen[x.leg.key] ?? (x.leg.key === 'main' || x.leg.key === 'bundle' ? request.chosenResponseId : null);
    const row = x.result.rows.find((r) => r.id === (id ?? x.result!.recommendedId));
    return row?.allInMinor ?? null;
  };
  const combined = combineLegs(plan, Object.fromEntries(perLeg.map((x) => [x.leg.key, bestOf(x)])));
  const freight = perLeg.find((x) => x.leg.key === 'main' || x.leg.key === 'bundle')?.result ?? null;
  const rows = perLeg.flatMap((x) => x.result?.rows ?? []);
  // A late reply (the quote is already priced) is totalled and flagged, but the recommendation stays the
  // offer the quote was priced from: "Better rate arrived" compares against it, and the page shows it.
  const kept = options.keepRecommendation ? request.recommendation : null;
  await rateRequestsRepo.saveComparison(scope, rateRequestId, {
    recommendation: kept ?? {
      responseId: freight?.recommendedId ?? null,
      reason: freight?.reason ?? null,
      legs: Object.fromEntries(
        perLeg.map((x) => [
          x.leg.key,
          {
            responseId: x.result?.recommendedId ?? null,
            reason: x.result?.reason ?? null,
            allInMinor: bestOf(x),
          },
        ]),
      ),
      totalMinor: combined.totalMinor,
      missing: combined.missing,
    },
    rows: rows.map((r) => ({
      responseId: r.id,
      allInMinor: r.allInMinor,
      flags: r.flags as unknown as Array<Record<string, unknown>>,
    })),
  });
  return {
    rows,
    recommendedId: freight?.recommendedId ?? null,
    reason: freight?.reason ?? null,
    currency: tenant.currency,
    plan,
    perLeg,
    totalMinor: combined.totalMinor,
    missing: combined.missing,
  };
}

/**
 * A request's leg plan; one drafted before legs (B260) is one main leg, as it was asked. Chosen offers
 * per leg (a person's pick) travel with it as `chosen`.
 */
export function planOf(legs: unknown): LegPlan & { chosen?: Record<string, string> } {
  if (legs && typeof legs === 'object' && Array.isArray((legs as LegPlan).legs))
    return legs as LegPlan & { chosen?: Record<string, string> };
  return {
    bundled: false,
    legs: [{ key: 'main', covers: ['main'], country: '', source: 'suppliers', supplierTypes: [], own: null }],
  };
}

/** An own-tariff leg's cost in the company currency, from its basis and the shipment (B260). */
export function ownTariffCost(
  own: OwnTariffItem | null,
  qty: { chargeableKg: number; containers: number },
  ctx: { currency: string; fx: FxTable },
): number | null {
  if (!own) return null;
  const n =
    own.basis === 'per_container'
      ? Math.max(1, qty.containers)
      : own.basis === 'per_kg'
        ? qty.chargeableKg
        : 1;
  return convertMinor(Math.round(own.amountMinor * n), own.currency, ctx.currency, ctx.fx);
}

/** The lane's last bought price in rate memory, as an all-in in the company currency (outlier check). */
async function memoryAllIn(
  deps: CompareDeps,
  quote: { mode: string | null; originCode: string | null; destinationCode: string | null; cargo: unknown },
  before: Date,
): Promise<number | null> {
  const rows = await rateMemoryRepo.observationsForLane(deps.scope, {
    mode: quote.mode as Mode,
    origins: [quote.originCode!],
    destinations: [quote.destinationCode!],
    since: new Date(deps.now.getTime() - deps.rules.pricing.rateMemory.maxAgeDays * 86_400_000),
    before,
    timeZone: deps.timeZone,
  });
  const bought = rows.find((r) => r.kind === 'bought' && r.status !== 'dismissed');
  if (!bought) return null;
  const containers = ((quote.cargo as { containers?: Array<{ count: number }> }).containers ?? []).reduce(
    (s, c) => s + c.count,
    0,
  );
  const qty =
    bought.unit.startsWith('per_2') || bought.unit.startsWith('per_4') ? Math.max(1, containers) : 1;
  if (bought.unit === 'per_kg' || bought.unit === 'per_cbm' || bought.unit === 'per_wm') return null;
  const tenant = await tenantsRepo.getTenant(deps.scope);
  return convertMinor(
    Number(bought.priceMinor) * qty,
    bought.currency,
    tenant.currency,
    deps.rules.invoices.fx,
  );
}
