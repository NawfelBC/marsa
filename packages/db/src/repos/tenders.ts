import type { TenderLaneSource, TenderStatus } from '@marsa/core/enums';
import type { TenderMapping } from '@marsa/core/tender';
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { files, organizations, tenderLanes, tenders } from '../schema';

// The Tender Analyst's data (02 §3.12): the tender and its file, the mapping the AI suggested and the
// one a person confirmed, the lanes with their prices or gaps, the counts the screens show, and the
// filled output file.

export type Tender = typeof tenders.$inferSelect;
export type TenderLane = typeof tenderLanes.$inferSelect;

export interface TenderStrategy {
  markupPercent: number | null;
  volumeDiscount: { minVolume: number; reducePoints: number } | null;
}

export interface TenderMappingState {
  /** The sheets read from the file, with their headers (for the review step's dropdowns). */
  sheets: Array<{
    name: string;
    headerRow: number;
    headers: string[];
    rows: number;
    preview?: string[][];
    /** The first 25 rows, so a person can choose another header row. */
    top?: string[][];
  }>;
  /** The AI's suggestion per sheet, with a confidence per column. */
  suggestions: Array<{ sheet: string; confidence: Record<string, number>; notes: string | null }>;
  /** What will be priced: suggested first, then as a person confirmed it. */
  mappings: TenderMapping[];
  confirmed: boolean;
}

export async function createTender(
  scope: TenantDb,
  input: { name: string; customerId: string | null; fileId: string; deadlineAt: Date | null },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(tenders)
    .values({ tenantId: scope.tenantId, ...input })
    .returning({ id: tenders.id });
  return row!.id;
}

const withCustomer = {
  tender: tenders,
  customerName: organizations.name,
  filename: files.filename,
};

export async function listTenders(scope: TenantDb) {
  return unwrap(scope)
    .select(withCustomer)
    .from(tenders)
    .leftJoin(
      organizations,
      and(eq(organizations.id, tenders.customerId), eq(organizations.tenantId, tenders.tenantId)),
    )
    .leftJoin(files, and(eq(files.id, tenders.fileId), eq(files.tenantId, tenders.tenantId)))
    .where(tenantWhere(scope, tenders.tenantId))
    .orderBy(desc(tenders.createdAt))
    .limit(200);
}

export async function getTender(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select(withCustomer)
    .from(tenders)
    .leftJoin(
      organizations,
      and(eq(organizations.id, tenders.customerId), eq(organizations.tenantId, tenders.tenantId)),
    )
    .leftJoin(files, and(eq(files.id, tenders.fileId), eq(files.tenantId, tenders.tenantId)))
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * Moves a tender on, only from the statuses given (two clicks or a retried job never start the same
 * step twice). False when the tender was not in one of them.
 */
export async function moveTender(
  scope: TenantDb,
  id: string,
  input: { from: TenderStatus[]; to: TenderStatus; error?: string | null; now: Date },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(tenders)
    .set({ status: input.to, error: input.error ?? null, updatedAt: input.now })
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, id), inArray(tenders.status, input.from)))
    .returning({ id: tenders.id });
  return rows.length > 0;
}

/** The AI's suggestion, ready for a person to review (02 §3.12 step 2: `mapping_review`). */
export async function saveMapping(
  scope: TenantDb,
  id: string,
  input: { state: TenderMappingState; currency: string | null; laneCount: number; now: Date },
): Promise<void> {
  await unwrap(scope)
    .update(tenders)
    .set({
      sheetMapping: input.state as unknown as Record<string, unknown>,
      currency: input.currency,
      laneCount: input.laneCount,
      status: 'mapping_review',
      error: null,
      updatedAt: input.now,
    })
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, id)));
}

/** A person confirmed the mapping and the strategy: pricing starts (only from review states). */
export async function confirmMapping(
  scope: TenantDb,
  id: string,
  input: {
    state: TenderMappingState;
    strategy: TenderStrategy;
    currency: string;
    deadlineAt: Date | null;
    now: Date;
  },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(tenders)
    .set({
      sheetMapping: { ...input.state, confirmed: true } as unknown as Record<string, unknown>,
      strategy: input.strategy as unknown as Record<string, unknown>,
      currency: input.currency,
      deadlineAt: input.deadlineAt,
      status: 'pricing',
      error: null,
      updatedAt: input.now,
    })
    .where(
      tenantWhere(
        scope,
        tenders.tenantId,
        eq(tenders.id, id),
        inArray(tenders.status, ['mapping_review', 'review', 'failed']),
      ),
    )
    .returning({ id: tenders.id });
  return rows.length > 0;
}

export interface LaneRow {
  sheet: string;
  rowIndex: number;
  originText: string;
  destinationText: string;
  originCode: string | null;
  destinationCode: string | null;
  mode: TenderLane['mode'];
  equipment: string | null;
  volume: number | null;
  volumeUnit: string | null;
  sellPriceMinor: number | null;
  costPriceMinor: number | null;
  currency: string | null;
  source: TenderLaneSource;
  rateId: string | null;
  gapReason: string | null;
  notes: string | null;
  prices: Array<{ column: number; band: string | null; sellMinor: number; costMinor: number }>;
  carrier: string | null;
  transitDays: number | null;
  rateValidTo: string | null;
  duplicateOfRow: number | null;
}

/**
 * The priced lanes (02 §3.12 steps 4–5), upserted by sheet and row: running pricing again replaces
 * what the crew wrote but never a price a person edited, and lanes no longer in the mapping go.
 */
export async function saveLanes(scope: TenantDb, tenderId: string, lanes: LaneRow[]): Promise<void> {
  await inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    const keep = lanes.map((l) => `${l.sheet}|${l.rowIndex}`);
    await db
      .delete(tenderLanes)
      .where(
        tenantWhere(
          tx,
          tenderLanes.tenantId,
          eq(tenderLanes.tenderId, tenderId),
          keep.length
            ? notInArray(sql`${tenderLanes.sheet} || '|' || ${tenderLanes.rowIndex}::text`, keep)
            : undefined,
        ),
      );
    for (let i = 0; i < lanes.length; i += 500) {
      const chunk = lanes.slice(i, i + 500).map((l) => ({ ...l, tenantId: tx.tenantId, tenderId }));
      await db
        .insert(tenderLanes)
        .values(chunk)
        .onConflictDoUpdate({
          target: [tenderLanes.tenantId, tenderLanes.tenderId, tenderLanes.sheet, tenderLanes.rowIndex],
          set: {
            originText: sql`excluded.origin_text`,
            destinationText: sql`excluded.destination_text`,
            originCode: sql`excluded.origin_code`,
            destinationCode: sql`excluded.destination_code`,
            mode: sql`excluded.mode`,
            equipment: sql`excluded.equipment`,
            volume: sql`excluded.volume`,
            volumeUnit: sql`excluded.volume_unit`,
            sellPriceMinor: sql`excluded.sell_price_minor`,
            costPriceMinor: sql`excluded.cost_price_minor`,
            currency: sql`excluded.currency`,
            source: sql`excluded.source`,
            rateId: sql`excluded.rate_id`,
            gapReason: sql`excluded.gap_reason`,
            notes: sql`excluded.notes`,
            prices: sql`excluded.prices`,
            carrier: sql`excluded.carrier`,
            transitDays: sql`excluded.transit_days`,
            rateValidTo: sql`excluded.rate_valid_to`,
            duplicateOfRow: sql`excluded.duplicate_of_row`,
          },
          setWhere: sql`${tenderLanes.edited} = false`,
        });
    }
  });
}

/** The counts the list and the progress show, recomputed from the lanes. */
export async function refreshCounts(scope: TenantDb, tenderId: string, now: Date) {
  const [counts] = await unwrap(scope)
    .select({
      lanes: sql<number>`count(*)::int`,
      gaps: sql<number>`count(*) filter (where ${tenderLanes.source} = 'gap')::int`,
    })
    .from(tenderLanes)
    .where(tenantWhere(scope, tenderLanes.tenantId, eq(tenderLanes.tenderId, tenderId)));
  const lanes = counts?.lanes ?? 0;
  const gaps = counts?.gaps ?? 0;
  await unwrap(scope)
    .update(tenders)
    .set({ laneCount: lanes, pricedCount: lanes - gaps, gapCount: gaps, updatedAt: now })
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, tenderId)));
  return { lanes, priced: lanes - gaps, gaps };
}

/** Progress while pricing runs: the counts so far (the page polls them). */
export async function setProgress(
  scope: TenantDb,
  tenderId: string,
  input: { lanes: number; priced: number; gaps: number; now: Date },
) {
  await unwrap(scope)
    .update(tenders)
    .set({ laneCount: input.lanes, pricedCount: input.priced, gapCount: input.gaps, updatedAt: input.now })
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, tenderId)));
}

export type LaneFilter = 'all' | 'gaps' | 'low_margin' | 'edited';

/** The review grid (02 §3.12 UI step 3), in sheet order. */
export async function lanesOf(
  scope: TenantDb,
  tenderId: string,
  input: { filter: LaneFilter; lowMarkupPercent: number; limit: number; offset: number },
) {
  const filter =
    input.filter === 'gaps'
      ? eq(tenderLanes.source, 'gap')
      : input.filter === 'edited'
        ? eq(tenderLanes.edited, true)
        : input.filter === 'low_margin'
          ? sql`${tenderLanes.costPriceMinor} > 0 and (${tenderLanes.sellPriceMinor} - ${tenderLanes.costPriceMinor}) * 100.0 / ${tenderLanes.costPriceMinor} < ${input.lowMarkupPercent}`
          : undefined;
  const [rows, [total]] = await Promise.all([
    unwrap(scope)
      .select()
      .from(tenderLanes)
      .where(tenantWhere(scope, tenderLanes.tenantId, eq(tenderLanes.tenderId, tenderId), filter))
      .orderBy(asc(tenderLanes.sheet), asc(tenderLanes.rowIndex))
      .limit(input.limit)
      .offset(input.offset),
    unwrap(scope)
      .select({ n: sql<number>`count(*)::int` })
      .from(tenderLanes)
      .where(tenantWhere(scope, tenderLanes.tenantId, eq(tenderLanes.tenderId, tenderId), filter)),
  ]);
  return { rows, total: total?.n ?? 0 };
}

/** Every lane, for the output file and the gap requests. */
export async function allLanes(scope: TenantDb, tenderId: string): Promise<TenderLane[]> {
  return unwrap(scope)
    .select()
    .from(tenderLanes)
    .where(tenantWhere(scope, tenderLanes.tenantId, eq(tenderLanes.tenderId, tenderId)))
    .orderBy(asc(tenderLanes.sheet), asc(tenderLanes.rowIndex));
}

/**
 * A person's price (02 §3.12 UI step 3): the lane becomes `manual` and is kept when pricing runs again.
 * The price column is the band's position; a gap filled by hand is no longer a gap.
 */
export async function editLanePrice(
  scope: TenantDb,
  input: { laneId: string; band: number; sellMinor: number; userName: string; now: Date },
): Promise<TenderLane | null> {
  return inTransaction(scope, async (tx) => {
    const [lane] = await unwrap(tx)
      .select()
      .from(tenderLanes)
      .where(tenantWhere(tx, tenderLanes.tenantId, eq(tenderLanes.id, input.laneId)))
      .for('update')
      .limit(1);
    if (!lane) return null;
    const prices = (
      lane.prices as Array<{ column: number; band: string | null; sellMinor: number; costMinor: number }>
    ).slice();
    if (prices[input.band]) prices[input.band] = { ...prices[input.band]!, sellMinor: input.sellMinor };
    else prices[input.band] = { column: -1, band: null, sellMinor: input.sellMinor, costMinor: 0 };
    const [row] = await unwrap(tx)
      .update(tenderLanes)
      .set({
        prices,
        sellPriceMinor: prices[0]?.sellMinor ?? input.sellMinor,
        source: 'manual',
        gapReason: null,
        edited: true,
        notes: `Price set by ${input.userName}`,
      })
      .where(tenantWhere(tx, tenderLanes.tenantId, eq(tenderLanes.id, input.laneId)))
      .returning();
    await refreshCounts(tx, lane.tenderId, input.now);
    return row ?? null;
  });
}

/** A partner's price for a gap lane (02 §3.12 step 5: "answers fill lanes"). */
export async function fillFromPartner(
  scope: TenantDb,
  input: {
    laneIds: string[];
    costMinor: number;
    sellMinor: number;
    currency: string;
    note: string;
    transitDays: number | null;
    validTo: string | null;
    now: Date;
  },
): Promise<number> {
  if (input.laneIds.length === 0) return 0;
  const rows = await unwrap(scope)
    .update(tenderLanes)
    .set({
      source: 'rate_request',
      gapReason: null,
      costPriceMinor: input.costMinor,
      sellPriceMinor: input.sellMinor,
      currency: input.currency,
      transitDays: input.transitDays,
      rateValidTo: input.validTo,
      notes: input.note,
      prices: sql`jsonb_build_array(jsonb_build_object('column', coalesce((${tenderLanes.prices} -> 0 ->> 'column')::int, -1), 'band', ${tenderLanes.prices} -> 0 -> 'band', 'sellMinor', ${input.sellMinor}::bigint, 'costMinor', ${input.costMinor}::bigint))`,
    })
    .where(
      tenantWhere(
        scope,
        tenderLanes.tenantId,
        inArray(tenderLanes.id, input.laneIds),
        eq(tenderLanes.source, 'gap'),
        eq(tenderLanes.edited, false),
      ),
    )
    .returning({ tenderId: tenderLanes.tenderId });
  const tenderIds = [...new Set(rows.map((r) => r.tenderId))];
  for (const id of tenderIds) await refreshCounts(scope, id, input.now);
  return rows.length;
}

/** Gap lanes asked of partners: the note on each says so (and the button does not ask twice). */
export async function markAsked(scope: TenantDb, laneIds: string[], note: string) {
  if (laneIds.length === 0) return;
  await unwrap(scope)
    .update(tenderLanes)
    .set({ notes: note })
    .where(tenantWhere(scope, tenderLanes.tenantId, inArray(tenderLanes.id, laneIds)));
}

export async function setOutput(scope: TenantDb, id: string, input: { fileId: string; now: Date }) {
  await unwrap(scope)
    .update(tenders)
    .set({ outputFileId: input.fileId, updatedAt: input.now })
    .where(tenantWhere(scope, tenders.tenantId, eq(tenders.id, id)));
}
