import { eq } from 'drizzle-orm';
import { anchorDate, type Anchor } from '@marsa/core/anchor';
import { DEMO_LOCAL_CHARGES, DEMO_MARGIN_RULES, DEMO_RATE_SHEETS } from '@marsa/fixtures';
import type { Database } from '../client';
import * as s from '../schema';

// The demo tenant's rate sheets, local charges and margin rules (09 §1.6): the Pricing Officer prices
// from these, and the seeded Q-1194 is what the engine gives over them (`pricing.test.ts`).

export async function insertPricing(
  database: Database,
  input: { tenantId: string; anchor: Anchor; organizations: Record<string, string> },
): Promise<void> {
  const { tenantId, anchor } = input;
  const org = (key: string | null) => (key ? (input.organizations[key] ?? null) : null);
  for (const sheet of DEMO_RATE_SHEETS) {
    const validTo = sheet.validToDay === null ? null : anchorDate(anchor, sheet.validToDay);
    const [row] = await database
      .insert(s.rateSheets)
      .values({
        tenantId,
        carrierId: org(sheet.carrier),
        name: sheet.name,
        mode: sheet.mode,
        direction: sheet.direction,
        currency: sheet.currency,
        validFrom: anchorDate(anchor, sheet.validFromDay),
        validTo,
        status: 'active',
        rowCount: sheet.rates.length,
        routeCount: sheet.routeCount,
      })
      .returning({ id: s.rateSheets.id });
    await database.insert(s.rates).values(
      sheet.rates.map((r) => ({
        tenantId,
        rateSheetId: row!.id,
        mode: sheet.mode,
        originCode: r.originCode,
        destinationCode: r.destinationCode,
        viaCode: r.viaCode,
        carrierId: org(r.carrier),
        service: r.service,
        routing: r.routing,
        transitDays: r.transitDays,
        unit: r.unit,
        breaks: r.breaks,
        minChargeMinor: r.minChargeMinor,
        currency: r.currency,
        surcharges: r.surcharges,
        validFrom: anchorDate(anchor, sheet.validFromDay),
        validTo: validTo ?? anchorDate(anchor, 3650),
        notes: r.notes ?? null,
      })),
    );
  }
  await database.insert(s.localCharges).values(
    DEMO_LOCAL_CHARGES.map((c) => ({
      tenantId,
      locationCode: c.locationCode,
      mode: c.mode,
      direction: c.direction,
      code: c.code,
      name: c.name,
      basis: c.basis,
      amountMinor: c.amountMinor,
      minChargeMinor: c.minChargeMinor ?? null,
      amountByContainer: c.amountByContainer ?? null,
      currency: c.currency,
      vatCategory: c.vatCategory,
    })),
  );
  await database.insert(s.marginRules).values(
    DEMO_MARGIN_RULES.map((r) => ({
      tenantId,
      scope: r.scope,
      mode: r.mode,
      customerId: org(r.customer),
      markupType: 'percent' as const,
      markupValue: r.markupPercent,
      floorPercent: r.floorPercent,
      priority: r.priority,
    })),
  );
}

/**
 * The rate rows each seeded quote option was priced from (`rateRefs`), as the pricing engine stores them:
 * the option's lane and routing matched to the seeded sheets, so Approvals and the replay can show the
 * rate row a price came from (FEATURES-WOW §8). An option with no matching row keeps no reference.
 */
export async function linkQuoteRates(database: Database, input: { tenantId: string }): Promise<number> {
  const rateRows = await database
    .select({
      id: s.rates.id,
      mode: s.rates.mode,
      originCode: s.rates.originCode,
      destinationCode: s.rates.destinationCode,
      routing: s.rates.routing,
    })
    .from(s.rates)
    .where(eq(s.rates.tenantId, input.tenantId));
  const quotes = await database
    .select({
      id: s.quotes.id,
      mode: s.quotes.mode,
      o: s.quotes.originCode,
      d: s.quotes.destinationCode,
      options: s.quotes.options,
    })
    .from(s.quotes)
    .where(eq(s.quotes.tenantId, input.tenantId));
  let linked = 0;
  for (const q of quotes) {
    const lane = rateRows.filter(
      (r) => r.mode === q.mode && r.originCode === q.o && r.destinationCode === q.d,
    );
    if (lane.length === 0 || q.options.length === 0) continue;
    const options = q.options.map((o) => {
      if (Array.isArray(o.rateRefs) && o.rateRefs.length > 0) return o;
      const routing = typeof o.routing === 'string' ? o.routing.toLowerCase() : 'direct';
      const rate = lane.find((r) => (r.routing ?? 'direct').toLowerCase() === routing);
      return rate ? { ...o, rateRefs: [rate.id] } : o;
    });
    if (options.some((o, i) => o !== q.options[i])) {
      await database.update(s.quotes).set({ options }).where(eq(s.quotes.id, q.id));
      linked++;
    }
  }
  return linked;
}
