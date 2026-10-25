import type { LocalCharge, MarginRule, RateRow } from '@marsa/core/freight';
import type { Mode } from '@marsa/core/enums';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { localCharges, marginRules, organizations, rateSheets, rates } from '../schema';

// The Pricing Officer's inputs (02 §3.6): rates from active sheets, the local charges and the margin rules,
// in the shapes the freight engine takes.

/** Rates on active sheets between any of the origins and any of the destinations (location groups). */
export async function ratesForLane(
  scope: TenantDb,
  input: { mode: Mode; origins: string[]; destinations: string[] },
): Promise<RateRow[]> {
  if (input.origins.length === 0 || input.destinations.length === 0) return [];
  const rows = await unwrap(scope)
    .select({
      id: rates.id,
      mode: rates.mode,
      originCode: rates.originCode,
      destinationCode: rates.destinationCode,
      viaCode: rates.viaCode,
      routing: rates.routing,
      carrierName: organizations.name,
      service: rates.service,
      transitDays: rates.transitDays,
      unit: rates.unit,
      breaks: rates.breaks,
      minChargeMinor: rates.minChargeMinor,
      currency: rates.currency,
      surcharges: rates.surcharges,
      validFrom: rates.validFrom,
      validTo: rates.validTo,
      sheetName: rateSheets.name,
    })
    .from(rates)
    .innerJoin(rateSheets, and(eq(rateSheets.id, rates.rateSheetId), eq(rateSheets.tenantId, rates.tenantId)))
    .leftJoin(
      organizations,
      and(eq(organizations.id, rates.carrierId), eq(organizations.tenantId, rates.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        rates.tenantId,
        eq(rates.mode, input.mode),
        eq(rateSheets.status, 'active'),
        inArray(rates.originCode, input.origins),
        inArray(rates.destinationCode, input.destinations),
      ),
    )
    .orderBy(asc(rates.originCode), asc(rates.destinationCode), asc(rates.id));
  return rows.map((r) => ({
    ...r,
    minChargeMinor: r.minChargeMinor === null ? null : Number(r.minChargeMinor),
    viaName: r.routing?.startsWith('via ') ? r.routing.slice(4) : null,
  }));
}

/** The active local charges at these locations for a mode. */
export async function localChargesAt(
  scope: TenantDb,
  input: { mode: Mode; locations: string[] },
): Promise<LocalCharge[]> {
  if (input.locations.length === 0) return [];
  const rows = await unwrap(scope)
    .select()
    .from(localCharges)
    .where(
      tenantWhere(
        scope,
        localCharges.tenantId,
        eq(localCharges.mode, input.mode),
        eq(localCharges.active, true),
        inArray(localCharges.locationCode, input.locations),
      ),
    )
    .orderBy(asc(localCharges.createdAt), asc(localCharges.id));
  return rows.map((c) => ({
    locationCode: c.locationCode,
    mode: c.mode,
    direction: c.direction,
    code: c.code,
    name: c.name,
    basis: c.basis,
    amountMinor: Number(c.amountMinor),
    minChargeMinor: c.minChargeMinor === null ? null : Number(c.minChargeMinor),
    amountByContainer: c.amountByContainer,
    currency: c.currency,
    vatCategory: c.vatCategory,
    active: c.active,
  }));
}

export async function marginRulesOf(scope: TenantDb): Promise<MarginRule[]> {
  const rows = await unwrap(scope)
    .select()
    .from(marginRules)
    .where(tenantWhere(scope, marginRules.tenantId))
    .orderBy(desc(marginRules.priority), asc(marginRules.createdAt));
  return rows.map((r) => ({
    scope: r.scope,
    mode: r.mode,
    customerId: r.customerId,
    originCode: r.originCode,
    destinationCode: r.destinationCode,
    markupType: r.markupType,
    markupValue: Number(r.markupValue),
    minMarginMinor: r.minMarginMinor === null ? null : Number(r.minMarginMinor),
    floorPercent: r.floorPercent === null ? null : Number(r.floorPercent),
    priority: r.priority,
  }));
}
