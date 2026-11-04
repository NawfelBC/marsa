import type { Mode } from '@marsa/core/enums';
import { compareOffers, convertMinor } from '@marsa/core/freight';
import type { Rules } from '@marsa/core/rules';
import { addDays, localDateString } from '@marsa/core/time';
import { quotesRepo, rateMemoryRepo, rateRequestsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import { offerOfResponse } from './offer';

// The offers of one rate request compared (02 §3.7 step 6, B252): each supplier's latest offer totalled
// all-in in the company currency, flagged, and one recommended. Stored, so the quote page, the approval
// and the Pricing Officer read the same comparison.

type CompareDeps = { scope: TenantDb; rules: Rules; now: Date; timeZone: string };

/** Every offer of a request compared again (B252): totals, flags and the recommendation stored. */
export async function compareRequest(deps: CompareDeps, rateRequestId: string) {
  const { scope, rules } = deps;
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, rateRequestId);
  if (!request) return null;
  const quote = request.quoteId ? await quotesRepo.getQuoteDetail(scope, request.quoteId) : null;
  const tenant = await tenantsRepo.getTenant(scope);
  const cargo = (quote?.cargo ?? request.cargo) as {
    grossWeightKg?: number;
    volumeCbm?: number;
    containers?: Array<{ count: number }>;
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
  const memory = quote?.mode && quote.originCode && quote.destinationCode ? await memoryAllIn(deps, quote) : null;
  const result = compareOffers(
    [...latest.values()].map((r) => ({
      id: r.id,
      supplierName: r.partnerName,
      offer: r.offer,
      receivedAt: r.createdAt,
    })),
    {
      fx: rules.invoices.fx,
      currency: tenant.currency,
      mode: quote?.mode ?? String(request.lane.mode ?? 'sea_fcl'),
      chargeableKg: Number(quote?.chargeableWeightKg ?? cargo.grossWeightKg ?? 0),
      volumeCbm: cargo.volumeCbm ?? 0,
      containers: (cargo.containers ?? []).reduce((s, c) => s + c.count, 0),
      readyDate: cargo.readyDate ?? today,
      quoteValidUntil: addDays(today, rules.pricing.quoteValidityDays),
      memoryMinor: memory,
    },
  );
  await rateRequestsRepo.saveComparison(scope, rateRequestId, {
    recommendation: { responseId: result.recommendedId, reason: result.reason },
    rows: result.rows.map((r) => ({
      responseId: r.id,
      allInMinor: r.allInMinor,
      flags: r.flags as unknown as Array<Record<string, unknown>>,
    })),
  });
  return { ...result, currency: tenant.currency };
}

/** The lane's last bought price in rate memory, as an all-in in the company currency (outlier check). */
async function memoryAllIn(
  deps: CompareDeps,
  quote: { mode: string | null; originCode: string | null; destinationCode: string | null; cargo: unknown },
): Promise<number | null> {
  const rows = await rateMemoryRepo.observationsForLane(deps.scope, {
    mode: quote.mode as Mode,
    origins: [quote.originCode!],
    destinations: [quote.destinationCode!],
    since: new Date(deps.now.getTime() - deps.rules.pricing.rateMemory.maxAgeDays * 86_400_000),
    timeZone: deps.timeZone,
  });
  const bought = rows.find((r) => r.kind === 'bought' && r.status !== 'dismissed');
  if (!bought) return null;
  const containers = ((quote.cargo as { containers?: Array<{ count: number }> }).containers ?? []).reduce(
    (s, c) => s + c.count,
    0,
  );
  const qty = bought.unit.startsWith('per_2') || bought.unit.startsWith('per_4') ? Math.max(1, containers) : 1;
  if (bought.unit === 'per_kg' || bought.unit === 'per_cbm' || bought.unit === 'per_wm') return null;
  const tenant = await tenantsRepo.getTenant(deps.scope);
  return convertMinor(Number(bought.priceMinor) * qty, bought.currency, tenant.currency, deps.rules.invoices.fx);
}

