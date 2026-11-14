import type { LocalCharge, MarginRule, ParsedRate, RateRow, RateUnit } from '@marsa/core/freight';
import type { Mode } from '@marsa/core/enums';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  localCharges,
  marginRules,
  organizations,
  rateMappingTemplates,
  rateSheets,
  rates,
  type RateSurcharge,
} from '../schema';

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
      sheetCreatedAt: rateSheets.createdAt,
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
    // A stable order down to the carrier and routing: seeded rows have random ids, and the order reaches
    // AI inputs, whose offline recordings must match from one seed to the next (D21).
    .orderBy(
      asc(rates.originCode),
      asc(rates.destinationCode),
      asc(organizations.name),
      asc(rates.service),
      asc(rates.routing),
      asc(rates.transitDays),
      asc(rates.id),
    );
  return rows.map(({ sheetCreatedAt, ...r }) => ({
    ...r,
    minChargeMinor: r.minChargeMinor === null ? null : Number(r.minChargeMinor),
    viaName: r.routing?.startsWith('via ') ? r.routing.slice(4) : null,
    importedAt: sheetCreatedAt.toISOString(),
  }));
}

/** Rate rows by id with their sheet (the evidence of a priced quote: Approvals §8, Replay §2). */
export async function ratesByIds(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select({
      id: rates.id,
      originCode: rates.originCode,
      destinationCode: rates.destinationCode,
      routing: rates.routing,
      service: rates.service,
      unit: rates.unit,
      breaks: rates.breaks,
      currency: rates.currency,
      validTo: rates.validTo,
      sheetName: rateSheets.name,
      sheetId: rateSheets.id,
    })
    .from(rates)
    .innerJoin(rateSheets, and(eq(rateSheets.id, rates.rateSheetId), eq(rateSheets.tenantId, rates.tenantId)))
    .where(tenantWhere(scope, rates.tenantId, inArray(rates.id, ids)));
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
    // Seeded charges share one created_at: their natural key breaks the tie, not a random id (D21).
    .orderBy(
      asc(localCharges.createdAt),
      asc(localCharges.locationCode),
      asc(localCharges.direction),
      asc(localCharges.code),
      asc(localCharges.id),
    );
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

// ---- Settings › Pricing (02 §2.11, §2.11.2) ----

/** Every rate sheet, newest first, with its carrier's name. */
export async function listRateSheets(scope: TenantDb) {
  return unwrap(scope)
    .select({
      id: rateSheets.id,
      name: rateSheets.name,
      mode: rateSheets.mode,
      currency: rateSheets.currency,
      validFrom: rateSheets.validFrom,
      validTo: rateSheets.validTo,
      status: rateSheets.status,
      rowCount: rateSheets.rowCount,
      routeCount: rateSheets.routeCount,
      importErrors: rateSheets.importErrors,
      carrierId: rateSheets.carrierId,
      carrierName: organizations.name,
      createdAt: rateSheets.createdAt,
    })
    .from(rateSheets)
    .leftJoin(
      organizations,
      and(eq(organizations.id, rateSheets.carrierId), eq(organizations.tenantId, rateSheets.tenantId)),
    )
    .where(tenantWhere(scope, rateSheets.tenantId))
    .orderBy(desc(rateSheets.createdAt));
}

export async function getRateSheet(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(rateSheets)
    .where(tenantWhere(scope, rateSheets.tenantId, eq(rateSheets.id, id)))
    .limit(1);
  return row ?? null;
}

/** A sheet being imported (status `importing`) from an uploaded file. */
/**
 * One sheet's rows as imported, lane by lane, to check against the carrier's file. The search matches a
 * code, a routing, a service or a carrier; `placeCodes` are the codes of the places named in it (the rows
 * keep codes only).
 */
export async function sheetRates(
  scope: TenantDb,
  sheetId: string,
  input: { search?: string | null; placeCodes?: string[]; limit: number; offset: number },
) {
  const carrier = organizations;
  const words = (input.search ?? '').trim();
  const like = `%${words.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const match = words
    ? or(
        ilike(rates.originCode, like),
        ilike(rates.destinationCode, like),
        ilike(rates.viaCode, like),
        ilike(rates.routing, like),
        ilike(rates.service, like),
        ilike(carrier.name, like),
        ...(input.placeCodes?.length
          ? [
              inArray(rates.originCode, input.placeCodes),
              inArray(rates.destinationCode, input.placeCodes),
              inArray(rates.viaCode, input.placeCodes),
            ]
          : []),
      )
    : undefined;
  const inSheet = eq(rates.rateSheetId, sheetId);
  const onCarrier = and(eq(carrier.id, rates.carrierId), eq(carrier.tenantId, rates.tenantId));
  const [rows, [total]] = await Promise.all([
    unwrap(scope)
      .select({
        id: rates.id,
        originCode: rates.originCode,
        destinationCode: rates.destinationCode,
        viaCode: rates.viaCode,
        carrierName: carrier.name,
        service: rates.service,
        routing: rates.routing,
        transitDays: rates.transitDays,
        unit: rates.unit,
        breaks: rates.breaks,
        minChargeMinor: rates.minChargeMinor,
        currency: rates.currency,
        surcharges: rates.surcharges,
        validFrom: rates.validFrom,
        validTo: rates.validTo,
        notes: rates.notes,
      })
      .from(rates)
      .leftJoin(carrier, onCarrier)
      .where(tenantWhere(scope, rates.tenantId, inSheet, match))
      .orderBy(asc(rates.originCode), asc(rates.destinationCode), asc(rates.unit), asc(rates.id))
      .limit(input.limit)
      .offset(input.offset),
    unwrap(scope)
      .select({ n: count() })
      .from(rates)
      .leftJoin(carrier, onCarrier)
      .where(tenantWhere(scope, rates.tenantId, inSheet, match)),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, surcharges: r.surcharges as RateSurcharge[] })),
    total: total?.n ?? 0,
  };
}

export async function createRateSheet(
  scope: TenantDb,
  input: {
    name: string;
    carrierId: string | null;
    mode: Mode;
    currency: string;
    validFrom: string;
    validTo: string | null;
    fileId: string | null;
    uploadedBy: string | null;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(rateSheets)
    .values({ ...input, tenantId: scope.tenantId, status: 'importing' })
    .returning({ id: rateSheets.id });
  return row!.id;
}

/**
 * The parsed rows go live (02 §2.11.2 steps 5–6): rates written, the row errors kept, the sheet active,
 * and an older active sheet of the same carrier and mode expires when the new one starts. Importing a
 * sheet twice replaces its rates. `replacesId` names the sheet a person chose to replace: it ends the day
 * before the new one starts (or right away when it starts on the same day or later), whatever its carrier.
 */
export async function activateRateSheet(
  scope: TenantDb,
  sheetId: string,
  input: {
    rates: Array<{
      originCode: string;
      destinationCode: string;
      viaCode: string | null;
      carrierId: string | null;
      service: string;
      routing: string | null;
      transitDays: number | null;
      unit: RateUnit;
      breaks: Array<{ minQty: number; priceMinor: number }>;
      minChargeMinor: number | null;
      currency: string;
      surcharges: Array<{
        code: string;
        name: string;
        basis: string;
        amountMinor: number;
        currency: string;
        percent?: number;
      }>;
      validFrom: string;
      validTo: string;
      notes: string | null;
    }>;
    errors: Array<{ row: number; message: string }>;
    routeCount: number;
    mappingTemplateId: string | null;
    replacesId?: string | null;
  },
): Promise<{ expired: number }> {
  return inTransaction(scope, async (tx) => {
    const [sheet] = await unwrap(tx)
      .select()
      .from(rateSheets)
      .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.id, sheetId)))
      .limit(1);
    if (!sheet) throw new Error('rate sheet not found');
    await unwrap(tx)
      .delete(rates)
      .where(tenantWhere(tx, rates.tenantId, eq(rates.rateSheetId, sheetId)));
    for (let i = 0; i < input.rates.length; i += 500) {
      await unwrap(tx)
        .insert(rates)
        .values(
          input.rates.slice(i, i + 500).map((r) => ({
            ...r,
            surcharges: r.surcharges as RateSurcharge[],
            tenantId: tx.tenantId,
            rateSheetId: sheetId,
            mode: sheet.mode,
          })),
        );
    }
    await unwrap(tx)
      .update(rateSheets)
      .set({
        status: 'active',
        rowCount: input.rates.length,
        routeCount: input.routeCount,
        importErrors: input.errors,
        mappingTemplateId: input.mappingTemplateId,
      })
      .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.id, sheetId)));
    const replacesId = input.replacesId && input.replacesId !== sheetId ? input.replacesId : null;
    let replaced = 0;
    if (replacesId) {
      const [old] = await unwrap(tx)
        .select({ validFrom: rateSheets.validFrom })
        .from(rateSheets)
        .where(
          tenantWhere(
            tx,
            rateSheets.tenantId,
            eq(rateSheets.id, replacesId),
            eq(rateSheets.status, 'active'),
          ),
        )
        .limit(1);
      if (old) {
        replaced = 1;
        if (sheet.validFrom && (old.validFrom ?? '0001-01-01') < sheet.validFrom) {
          await endBefore(tx, [replacesId], sheet.validFrom);
        } else {
          // A corrected version of a sheet from the same day: the old one stops now.
          await unwrap(tx)
            .update(rateSheets)
            .set({ status: 'expired' })
            .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.id, replacesId)));
        }
      }
    }
    if (!sheet.carrierId || !sheet.validFrom) return { expired: replaced };
    // Older sheets of the carrier and mode (started before this one) end the day before it starts: they
    // stay active until then, so a sheet starting next week leaves no gap today (02 §2.11.2 step 6). A
    // sheet that starts on or after this one is never touched (a backdated import cannot shorten it).
    const older = await unwrap(tx)
      .select({ id: rateSheets.id, validFrom: rateSheets.validFrom })
      .from(rateSheets)
      .where(
        tenantWhere(
          tx,
          rateSheets.tenantId,
          eq(rateSheets.carrierId, sheet.carrierId),
          eq(rateSheets.mode, sheet.mode),
          eq(rateSheets.status, 'active'),
          ne(rateSheets.id, sheetId),
          ...(replacesId ? [ne(rateSheets.id, replacesId)] : []),
          sql`coalesce(${rateSheets.validFrom}, '0001-01-01'::date) < ${sheet.validFrom}::date`,
        ),
      );
    if (older.length === 0) return { expired: replaced };
    await endBefore(
      tx,
      older.map((o) => o.id),
      sheet.validFrom,
    );
    return { expired: older.length + replaced };
  });
}

/** Sheets (and their rates) end the day before `validFrom`, never later than they already did. */
async function endBefore(tx: TenantDb, ids: string[], validFrom: string): Promise<void> {
  const dayBefore = sql`(${validFrom}::date - 1)`;
  await unwrap(tx)
    .update(rateSheets)
    .set({ validTo: sql`least(coalesce(${rateSheets.validTo}, ${dayBefore}), ${dayBefore})` })
    .where(tenantWhere(tx, rateSheets.tenantId, inArray(rateSheets.id, ids)));
  await unwrap(tx)
    .update(rates)
    .set({ validTo: sql`least(${rates.validTo}, ${dayBefore})` })
    .where(tenantWhere(tx, rates.tenantId, inArray(rates.rateSheetId, ids)));
}

/** A person stops an active sheet: its rates are no longer quoted from. False when it was not active. */
export async function expireRateSheet(scope: TenantDb, sheetId: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(rateSheets)
    .set({ status: 'expired' })
    .where(
      tenantWhere(scope, rateSheets.tenantId, eq(rateSheets.id, sheetId), eq(rateSheets.status, 'active')),
    )
    .returning({ id: rateSheets.id });
  return rows.length > 0;
}

/** An import that could not be saved: the sheet is shown as failed, never left "importing". */
export async function markRateSheetFailed(scope: TenantDb, sheetId: string): Promise<void> {
  await unwrap(scope)
    .update(rateSheets)
    .set({ status: 'failed' })
    .where(
      tenantWhere(scope, rateSheets.tenantId, eq(rateSheets.id, sheetId), eq(rateSheets.status, 'importing')),
    );
}

/** A saved column mapping for a carrier's format, by its header signature (02 §2.11.2 step 2). */
export async function templateBySignature(scope: TenantDb, headerSignature: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(rateMappingTemplates)
    .where(
      tenantWhere(
        scope,
        rateMappingTemplates.tenantId,
        eq(rateMappingTemplates.headerSignature, headerSignature),
      ),
    )
    .orderBy(desc(rateMappingTemplates.createdAt))
    .limit(1);
  return row ?? null;
}

export async function saveTemplate(
  scope: TenantDb,
  input: {
    name: string;
    carrierId: string | null;
    headerSignature: string;
    mapping: Record<string, unknown>;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(rateMappingTemplates)
    .values({ ...input, tenantId: scope.tenantId })
    .returning({ id: rateMappingTemplates.id });
  return row!.id;
}

/** The saved column mappings, newest first, with the carrier's name (Settings › Rate sheets). */
export async function listTemplates(scope: TenantDb) {
  return unwrap(scope)
    .select({
      id: rateMappingTemplates.id,
      name: rateMappingTemplates.name,
      carrierName: organizations.name,
      createdAt: rateMappingTemplates.createdAt,
    })
    .from(rateMappingTemplates)
    .leftJoin(
      organizations,
      and(
        eq(organizations.id, rateMappingTemplates.carrierId),
        eq(organizations.tenantId, rateMappingTemplates.tenantId),
      ),
    )
    .where(tenantWhere(scope, rateMappingTemplates.tenantId))
    .orderBy(desc(rateMappingTemplates.createdAt));
}

/** A mapping no longer wanted; sheets imported with it keep their rates (the link is cleared). */
export async function deleteTemplate(scope: TenantDb, id: string): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    await unwrap(tx)
      .update(rateSheets)
      .set({ mappingTemplateId: null })
      .where(tenantWhere(tx, rateSheets.tenantId, eq(rateSheets.mappingTemplateId, id)));
    const rows = await unwrap(tx)
      .delete(rateMappingTemplates)
      .where(tenantWhere(tx, rateMappingTemplates.tenantId, eq(rateMappingTemplates.id, id)))
      .returning({ id: rateMappingTemplates.id });
    return rows.length > 0;
  });
}

/** Every local charge, by location, mode and direction (02 §2.11 local-charges). */
export async function listLocalCharges(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select()
    .from(localCharges)
    .where(tenantWhere(scope, localCharges.tenantId))
    .orderBy(
      asc(localCharges.locationCode),
      asc(localCharges.mode),
      asc(localCharges.direction),
      asc(localCharges.code),
    );
  return rows.map((c) => ({
    ...c,
    amountMinor: Number(c.amountMinor),
    minChargeMinor: c.minChargeMinor === null ? null : Number(c.minChargeMinor),
  }));
}

export interface LocalChargeInput {
  locationCode: string;
  mode: Mode;
  direction: 'import' | 'export' | 'cross_trade';
  code: string;
  name: string;
  basis: 'per_shipment' | 'per_container' | 'per_kg' | 'per_cbm' | 'per_document';
  amountMinor: number;
  minChargeMinor: number | null;
  /** Per container, by size ("20", "40", "40hc"), when the sizes cost differently. */
  amountByContainer?: Record<string, number> | null;
  currency: string;
  vatCategory: 'standard' | 'zero' | 'exempt' | 'out_of_scope';
  active: boolean;
}

export async function saveLocalCharge(
  scope: TenantDb,
  id: string | null,
  input: LocalChargeInput,
): Promise<string> {
  if (id) {
    const [row] = await unwrap(scope)
      .update(localCharges)
      .set(input)
      .where(tenantWhere(scope, localCharges.tenantId, eq(localCharges.id, id)))
      .returning({ id: localCharges.id });
    if (!row) throw new Error('local charge not found');
    return row.id;
  }
  const [row] = await unwrap(scope)
    .insert(localCharges)
    .values({ ...input, tenantId: scope.tenantId })
    .returning({ id: localCharges.id });
  return row!.id;
}

export async function deleteLocalCharge(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .delete(localCharges)
    .where(tenantWhere(scope, localCharges.tenantId, eq(localCharges.id, id)))
    .returning({ id: localCharges.id });
  return rows.length > 0;
}

/** Margin rules with the customer's name, the most specific first (02 §2.11 pricing › Manage). */
export async function listMarginRules(scope: TenantDb) {
  const rows = await unwrap(scope)
    .select({ rule: marginRules, customerName: organizations.name })
    .from(marginRules)
    .leftJoin(
      organizations,
      and(eq(organizations.id, marginRules.customerId), eq(organizations.tenantId, marginRules.tenantId)),
    )
    .where(tenantWhere(scope, marginRules.tenantId))
    .orderBy(asc(marginRules.scope), desc(marginRules.priority), asc(organizations.name));
  return rows.map((r) => ({
    ...r.rule,
    markupValue: Number(r.rule.markupValue),
    floorPercent: r.rule.floorPercent === null ? null : Number(r.rule.floorPercent),
    minMarginMinor: r.rule.minMarginMinor === null ? null : Number(r.rule.minMarginMinor),
    customerName: r.customerName,
  }));
}

export interface MarginRuleInput {
  scope: 'default' | 'mode' | 'customer' | 'lane';
  mode: Mode | null;
  customerId: string | null;
  originCode: string | null;
  destinationCode: string | null;
  markupType: 'percent' | 'fixed';
  markupValue: number;
  floorPercent: number | null;
  minMarginMinor: number | null;
  priority: number;
}

export async function saveMarginRule(
  scope: TenantDb,
  id: string | null,
  input: MarginRuleInput,
): Promise<string> {
  if (id) {
    const [row] = await unwrap(scope)
      .update(marginRules)
      .set(input)
      .where(tenantWhere(scope, marginRules.tenantId, eq(marginRules.id, id)))
      .returning({ id: marginRules.id });
    if (!row) throw new Error('margin rule not found');
    return row.id;
  }
  const [row] = await unwrap(scope)
    .insert(marginRules)
    .values({ ...input, tenantId: scope.tenantId })
    .returning({ id: marginRules.id });
  return row!.id;
}

export async function deleteMarginRule(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .delete(marginRules)
    .where(tenantWhere(scope, marginRules.tenantId, eq(marginRules.id, id)))
    .returning({ id: marginRules.id });
  return rows.length > 0;
}

/**
 * A rate sheet that arrived by email, approved by a person (B281): each sheet of the approved payload is
 * created and activated with exactly the rows shown in the approval, then audited. Safe to run twice: a
 * file already imported is not imported again (the executor may retry).
 */
export async function importEmailedSheets(
  scope: TenantDb,
  input: {
    fileId: string;
    uploadedBy: string | null;
    sheets: Array<{
      name: string;
      mode: Mode;
      currency: string;
      validFrom: string;
      validTo: string;
      lanes: number;
      rates: ParsedRate[];
    }>;
  },
): Promise<{ sheetIds: string[]; rates: number; already: boolean }> {
  // Per sheet (file and mode): a retry after a failure part-way finishes the sheets still missing, and a
  // sheet left half-made ("importing") by a crash is set aside first.
  await unwrap(scope)
    .update(rateSheets)
    .set({ status: 'failed' })
    .where(
      tenantWhere(
        scope,
        rateSheets.tenantId,
        eq(rateSheets.fileId, input.fileId),
        eq(rateSheets.status, 'importing'),
      ),
    );
  const existing = await unwrap(scope)
    .select({ id: rateSheets.id, mode: rateSheets.mode })
    .from(rateSheets)
    .where(
      tenantWhere(
        scope,
        rateSheets.tenantId,
        eq(rateSheets.fileId, input.fileId),
        inArray(rateSheets.status, ['active', 'expired']),
      ),
    );
  const done = new Set(existing.map((e) => e.mode));
  const missing = input.sheets.filter((s) => !done.has(s.mode));
  if (missing.length === 0) return { sheetIds: existing.map((s) => s.id), rates: 0, already: true };
  const sheetIds: string[] = [];
  let total = 0;
  for (const sheet of missing) {
    const sheetId = await createRateSheet(scope, {
      name: sheet.name,
      carrierId: null,
      mode: sheet.mode,
      currency: sheet.currency,
      validFrom: sheet.validFrom,
      validTo: sheet.validTo,
      fileId: input.fileId,
      uploadedBy: input.uploadedBy,
    });
    await activateRateSheet(scope, sheetId, {
      rates: sheet.rates.map((r) => ({
        originCode: r.originCode,
        destinationCode: r.destinationCode,
        viaCode: r.viaCode,
        carrierId: null,
        service: r.service,
        routing: r.routing,
        transitDays: r.transitDays,
        unit: r.unit,
        breaks: r.breaks,
        minChargeMinor: r.minChargeMinor,
        currency: r.currency,
        surcharges: r.surcharges,
        validFrom: r.validFrom,
        validTo: r.validTo,
        notes: r.carrierName ? `Quoted by ${r.carrierName}` : null,
      })),
      errors: [],
      routeCount: sheet.lanes,
      mappingTemplateId: null,
    });
    await writeAudit(scope, {
      action: 'rate_sheet.imported',
      summary: `Imported ${sheet.name} from an email: ${sheet.rates.length} rates on ${sheet.lanes} lanes`,
      subjectType: 'rate_sheet',
      subjectId: sheetId,
      details: { fileId: input.fileId, fromEmail: true },
    });
    sheetIds.push(sheetId);
    total += sheet.rates.length;
  }
  return { sheetIds: [...existing.map((e) => e.id), ...sheetIds], rates: total, already: false };
}
