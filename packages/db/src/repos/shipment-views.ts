import { calendarWeek } from '@marsa/core/metrics';
import { displayOrganizationName } from '@marsa/core/names';
import {
  ACTIVE_STAGES,
  documentCounts,
  documentOrder,
  journeySteps,
  keyDate,
  needsAttention,
  requirementLine,
  shipmentState,
  type KeyDate,
  type RequirementLike,
  type ShipmentState,
} from '@marsa/core/shipments';
import type { DocType, Mode, ShipmentStage } from '@marsa/core/enums';
import {
  clocksFromFacts,
  freeTimeChip,
  freeTimePressure,
  mostPressing,
  type FreeTimeChip,
} from '@marsa/core/tracking';
import {
  aliasedTable,
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  max,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  checks,
  documentRequirements,
  documents,
  files,
  messages,
  organizations,
  shipmentEvents,
  shipmentFinancials,
  shipments,
} from '../schema';
import { normalizeRef } from './shipments';
import { getRules } from './tenants';
import { arrivalNoticeFactsFor, milestonesFor } from './tracking';

// What the shipment screens show (02 §2.6): rows with their computed status, the KPI cards, the
// "needing attention" list (D13) and the detail page. Status words come from @marsa/core/shipments.

export type ModeFamily = 'sea' | 'air' | 'road';

const FAMILY_MODES: Record<ModeFamily, Mode[]> = {
  sea: ['sea_fcl', 'sea_lcl'],
  air: ['air'],
  road: ['road'],
};

export function modeFamily(mode: Mode): ModeFamily {
  return mode === 'air' ? 'air' : mode === 'road' ? 'road' : 'sea';
}

/** Rows per page on the Shipments list (09 §1.5: "Showing 10 of 142"). */
export const PAGE_SIZE = 10;

export interface ShipmentFilter {
  mode?: ModeFamily;
  stage?: ShipmentStage;
  customerId?: string;
  /** Only shipments that need attention (urgency 1–4, B32). */
  attention?: boolean;
  /** Ref, B/L, container, AWB or customer name. */
  q?: string;
  /** This calendar week's arrivals (ETA) or departures (ETD): the same window as the counts in `kpis`. */
  week?: 'arriving' | 'departing';
  /** "Free time ending": a container within the alert window, past it, or with free time unknown. */
  freeTime?: boolean;
}

export interface ShipmentRow {
  id: string;
  ref: string;
  stage: ShipmentStage;
  mode: Mode;
  containers: Array<{ number?: string | null; type: string }>;
  packageType: string | null;
  customerId: string | null;
  customerName: string | null;
  originName: string | null;
  destinationName: string | null;
  keyDate: KeyDate;
  documents: { received: number; required: number };
  state: ShipmentState;
  lastActivityAt: Date | null;
  /** The free-time chip ("2 days free", "Free time unknown"), when a container's clock is close. */
  freeTime: FreeTimeChip | null;
}

type Base = Awaited<ReturnType<typeof baseRows>>[number];

async function baseRows(scope: TenantDb, where: ReturnType<typeof and>) {
  const customer = aliasedTable(organizations, 'customer');
  return unwrap(scope)
    .select({
      id: shipments.id,
      ref: shipments.ref,
      stage: shipments.stage,
      statusFlag: shipments.statusFlag,
      mode: shipments.mode,
      direction: shipments.direction,
      containers: shipments.containers,
      packageType: shipments.packageType,
      customerId: shipments.customerId,
      customerName: customer.name,
      originName: shipments.originName,
      destinationName: shipments.destinationName,
      destinationCode: shipments.destinationCode,
      etd: shipments.etd,
      eta: shipments.eta,
      atd: shipments.atd,
      ata: shipments.ata,
      readyAt: shipments.readyAt,
      currentLocation: shipments.currentLocation,
      carrierId: shipments.carrierId,
    })
    .from(shipments)
    .leftJoin(customer, and(eq(customer.id, shipments.customerId), eq(customer.tenantId, scope.tenantId)))
    .where(tenantWhere(scope, shipments.tenantId, where));
}

/** Requirements, open cross-checks, pending approvals and last activity for a set of shipments. */
async function facts(scope: TenantDb, ids: string[]) {
  const database = unwrap(scope);
  if (ids.length === 0) {
    return {
      requirements: new Map(),
      mismatches: new Map(),
      pending: new Map(),
      activity: new Map(),
      milestones: new Map(),
      notices: new Map(),
      tracking: null,
    } as const;
  }
  const [reqRows, checkRows, approvalRows, activityRows, milestones, notices, rules] = await Promise.all([
    database
      .select({
        shipmentId: documentRequirements.shipmentId,
        docType: documentRequirements.docType,
        label: documentRequirements.label,
        status: documentRequirements.status,
        requiredForStage: documentRequirements.requiredForStage,
        dueAt: documentRequirements.dueAt,
        lastChasedAt: documentRequirements.lastChasedAt,
      })
      .from(documentRequirements)
      .where(
        tenantWhere(scope, documentRequirements.tenantId, inArray(documentRequirements.shipmentId, ids)),
      ),
    database
      .select({
        shipmentId: checks.subjectId,
        result: checks.result,
        field: checks.field,
        details: checks.details,
      })
      .from(checks)
      .where(
        tenantWhere(
          scope,
          checks.tenantId,
          eq(checks.kind, 'doc_crosscheck'),
          eq(checks.subjectType, 'shipment'),
          eq(checks.status, 'open'),
          inArray(checks.result, ['fail', 'warn']),
          inArray(checks.subjectId, ids),
        ),
      ),
    database
      .select({ shipmentId: approvals.shipmentId, kind: approvals.kind, crewRoleKey: approvals.crewRoleKey })
      .from(approvals)
      .where(
        tenantWhere(
          scope,
          approvals.tenantId,
          eq(approvals.status, 'pending'),
          inArray(approvals.shipmentId, ids),
        ),
      ),
    database
      .select({ shipmentId: shipmentEvents.shipmentId, at: max(shipmentEvents.occurredAt) })
      .from(shipmentEvents)
      .where(tenantWhere(scope, shipmentEvents.tenantId, inArray(shipmentEvents.shipmentId, ids)))
      .groupBy(shipmentEvents.shipmentId),
    milestonesFor(scope, ids),
    arrivalNoticeFactsFor(scope, ids),
    getRules(scope),
  ]);
  const group = <T extends { shipmentId: string | null }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      if (!row.shipmentId) continue;
      map.set(row.shipmentId, [...(map.get(row.shipmentId) ?? []), row]);
    }
    return map;
  };
  return {
    requirements: group(reqRows),
    mismatches: group(checkRows),
    pending: group(approvalRows),
    activity: new Map(activityRows.map((r) => [r.shipmentId, r.at ? new Date(r.at) : null])),
    milestones,
    notices,
    tracking: rules.tracking.enabled ? rules.tracking : null,
  };
}

function toRow(base: Base, f: Awaited<ReturnType<typeof facts>>, now: Date, timeZone: string): ShipmentRow {
  const requirements: RequirementLike[] = f.requirements.get(base.id) ?? [];
  const milestones = f.milestones.get(base.id) ?? [];
  // Free time only for shipments whose containers reported a discharge or gate-out.
  const clocks =
    f.tracking && milestones.length > 0
      ? clocksFromFacts({
          containers: base.containers.map((c) => c.number ?? '').filter(Boolean),
          customerId: base.customerId,
          carrierId: base.carrierId,
          milestones,
          destination: { code: base.destinationCode, name: base.destinationName },
          notice: f.notices.get(base.id) ?? null,
          tracking: f.tracking,
          now,
          timeZone,
        })
      : [];
  const window = f.tracking ? Math.max(0, ...f.tracking.freeTimeAlertDays) : 0;
  const state = shipmentState(
    {
      stage: base.stage,
      statusFlag: base.statusFlag,
      requirements,
      openMismatches: (f.mismatches.get(base.id) ?? []).map(
        (c: { result: 'fail' | 'warn'; field: string | null; details: Record<string, unknown> }) => ({
          result: c.result,
          field: c.field,
          docType: typeof c.details.docType === 'string' ? (c.details.docType as DocType) : null,
        }),
      ),
      pendingApprovals: f.pending.get(base.id) ?? [],
      ata: base.ata,
      now,
      freeTime: f.tracking ? freeTimePressure(clocks, f.tracking.freeTimeAlertDays) : null,
    },
    timeZone,
  );
  return {
    id: base.id,
    ref: base.ref,
    stage: base.stage,
    mode: base.mode,
    containers: base.containers,
    packageType: base.packageType,
    customerId: base.customerId,
    customerName: base.customerName ? displayOrganizationName(base.customerName) : null,
    originName: base.originName,
    destinationName: base.destinationName,
    keyDate: keyDate(base, timeZone),
    documents: documentCounts(requirements),
    state,
    lastActivityAt: f.activity.get(base.id) ?? null,
    freeTime: freeTimeChip(mostPressing(clocks, window)),
  };
}

/**
 * Default order (B32): needs attention first, by urgency; then everything else by latest activity, so
 * what the crew just touched is on top.
 */
export function compareRows(a: ShipmentRow, b: ShipmentRow): number {
  const rank = (r: ShipmentRow) => (needsAttention(r.state) ? r.state.urgency! : 9);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const at = (r: ShipmentRow) => r.lastActivityAt?.getTime() ?? 0;
  if (at(a) !== at(b)) return at(b) - at(a);
  return a.ref.localeCompare(b.ref);
}

/** Escapes LIKE wildcards so a search for "%" or "_" matches those characters, not everything. */
function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function filterWhere(filter: ShipmentFilter, week?: { start: Date; end: Date }) {
  const q = filter.q?.trim();
  const customer = aliasedTable(organizations, 'customer');
  const ref = q ? normalizeRef(q) : '';
  return and(
    inArray(shipments.stage, ACTIVE_STAGES),
    filter.mode ? inArray(shipments.mode, FAMILY_MODES[filter.mode]) : undefined,
    filter.stage ? eq(shipments.stage, filter.stage) : undefined,
    filter.customerId ? eq(shipments.customerId, filter.customerId) : undefined,
    filter.week && week
      ? and(
          gte(filter.week === 'arriving' ? shipments.eta : shipments.etd, week.start),
          lt(filter.week === 'arriving' ? shipments.eta : shipments.etd, week.end),
        )
      : undefined,
    q
      ? or(
          ilike(shipments.ref, `%${likeEscape(q)}%`),
          ref
            ? sql`array_to_string(${shipments.refsNormalized}, ' ') like ${`%${likeEscape(ref)}%`}`
            : undefined,
          // The customer is joined by baseRows under the same alias.
          ilike(customer.name, `%${likeEscape(q)}%`),
        )
      : undefined,
  );
}

export interface ShipmentPage {
  rows: ShipmentRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}

/** Active shipments matching the filter, in the default order, one page at a time. */
export async function listRows(
  scope: TenantDb,
  options: { filter?: ShipmentFilter; page?: number; pageSize?: number; now: Date; timeZone: string },
): Promise<ShipmentPage> {
  const filter = options.filter ?? {};
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const bases = await baseRows(
    scope,
    filterWhere(filter, filter.week ? calendarWeek(options.now, options.timeZone) : undefined),
  );
  const f = await facts(
    scope,
    bases.map((b) => b.id),
  );
  let rows = bases.map((b) => toRow(b, f, options.now, options.timeZone)).sort(compareRows);
  if (filter.attention) rows = rows.filter((r) => needsAttention(r.state));
  if (filter.freeTime) rows = rows.filter((r) => r.freeTime !== null);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(Math.max(1, options.page ?? 1), pageCount);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    page,
    pageCount,
    pageSize,
  };
}

export interface ViewCounts {
  active: number;
  attention: number;
  arriving: number;
  departing: number;
}

/**
 * The counts on the Shipments view tabs, under the mode, customer and search being looked at: each is the
 * total of the list its tab opens (`listRows` with the same filter), so a tab never promises a different
 * number than it shows.
 */
export async function viewCounts(
  scope: TenantDb,
  options: { filter?: ShipmentFilter; now: Date; timeZone: string },
): Promise<ViewCounts> {
  const { mode, customerId, q } = options.filter ?? {};
  const bases = await baseRows(scope, filterWhere({ mode, customerId, q }));
  const f = await facts(
    scope,
    bases.map((b) => b.id),
  );
  const week = calendarWeek(options.now, options.timeZone);
  const inWeek = (at: Date | null) => at !== null && at >= week.start && at < week.end;
  return {
    active: bases.length,
    attention: bases.filter((b) => needsAttention(toRow(b, f, options.now, options.timeZone).state)).length,
    arriving: bases.filter((b) => inWeek(b.eta)).length,
    departing: bases.filter((b) => inWeek(b.etd)).length,
  };
}

/** Every active row matching a filter (export to Excel). */
export async function allRows(
  scope: TenantDb,
  options: { filter?: ShipmentFilter; now: Date; timeZone: string },
): Promise<ShipmentRow[]> {
  const result = await listRows(scope, { ...options, page: 1, pageSize: Number.MAX_SAFE_INTEGER });
  return result.rows;
}

/**
 * Mission Control's "Shipments needing attention" (D13): a status flag or a pending approval tied to the
 * shipment, ranked by urgency, then the nearest key date.
 */
export async function needingAttention(
  scope: TenantDb,
  options: { now: Date; timeZone: string; limit?: number },
): Promise<ShipmentRow[]> {
  const candidates = await baseRows(
    scope,
    and(
      inArray(shipments.stage, ACTIVE_STAGES),
      or(
        ne(shipments.statusFlag, 'ok'),
        sql`exists (select 1 from ${approvals} where ${approvals.tenantId} = ${scope.tenantId} and ${approvals.shipmentId} = ${shipments.id} and ${approvals.status} = 'pending')`,
      ),
    ),
  );
  const f = await facts(
    scope,
    candidates.map((c) => c.id),
  );
  const far = Number.MAX_SAFE_INTEGER;
  return candidates
    .map((c) => toRow(c, f, options.now, options.timeZone))
    .filter((r) => r.state.urgency !== null)
    .sort(
      (a, b) =>
        a.state.urgency! - b.state.urgency! ||
        (a.keyDate.at?.getTime() ?? far) - (b.keyDate.at?.getTime() ?? far) ||
        a.ref.localeCompare(b.ref),
    )
    .slice(0, options.limit ?? 4);
}

export interface ShipmentKpis {
  active: number;
  arriving: { total: number; sea: number; air: number; road: number };
  departing: number;
  documentsCompletePercent: number | null;
  needAttention: { total: number; missingDocuments: number; mismatches: number };
}

/** A few shipments by id as the Shipments list shows them, closed or cancelled ones included. */
export async function rowsOf(
  scope: TenantDb,
  ids: string[],
  options: { now: Date; timeZone: string },
): Promise<ShipmentRow[]> {
  if (ids.length === 0) return [];
  const bases = await baseRows(scope, inArray(shipments.id, ids));
  const f = await facts(
    scope,
    bases.map((b) => b.id),
  );
  return bases.map((b) => toRow(b, f, options.now, options.timeZone));
}

/** The status of a few shipments by id, as the Shipments list words it (search results). */
export async function statesOf(
  scope: TenantDb,
  ids: string[],
  options: { now: Date; timeZone: string },
): Promise<Map<string, ShipmentState>> {
  return new Map((await rowsOf(scope, ids, options)).map((r) => [r.id, r.state]));
}

/** Shipments still moving: the count beside Shipments in the app's sidebar. */
export async function activeCount(scope: TenantDb): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: count() })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, inArray(shipments.stage, ACTIVE_STAGES)));
  return row?.n ?? 0;
}

/** The four stat cards of the Shipments page (02 §2.6). */
export async function kpis(scope: TenantDb, options: { now: Date; timeZone: string }): Promise<ShipmentKpis> {
  const database = unwrap(scope);
  const week = calendarWeek(options.now, options.timeZone);
  const active = tenantWhere(scope, shipments.tenantId, inArray(shipments.stage, ACTIVE_STAGES));
  const [counts] = await database
    .select({
      active: count(),
      arrivingSea: sql<number>`count(*) filter (where ${shipments.mode} in ('sea_fcl', 'sea_lcl') and ${shipments.eta} >= ${week.start} and ${shipments.eta} < ${week.end})::int`,
      arrivingAir: sql<number>`count(*) filter (where ${shipments.mode} = 'air' and ${shipments.eta} >= ${week.start} and ${shipments.eta} < ${week.end})::int`,
      arrivingRoad: sql<number>`count(*) filter (where ${shipments.mode} = 'road' and ${shipments.eta} >= ${week.start} and ${shipments.eta} < ${week.end})::int`,
      departing: sql<number>`count(*) filter (where ${shipments.etd} >= ${week.start} and ${shipments.etd} < ${week.end})::int`,
      flagged: sql<number>`count(*) filter (where ${shipments.statusFlag} <> 'ok')::int`,
    })
    .from(shipments)
    .where(active);
  // Flagged shipments with an open document mismatch count as "mismatches", the rest as missing papers.
  const flaggedRows = await database
    .select({ id: shipments.id })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        inArray(shipments.stage, ACTIVE_STAGES),
        ne(shipments.statusFlag, 'ok'),
      ),
    );
  const mismatchRows = flaggedRows.length
    ? await database
        .selectDistinct({ id: checks.subjectId })
        .from(checks)
        .where(
          tenantWhere(
            scope,
            checks.tenantId,
            eq(checks.kind, 'doc_crosscheck'),
            eq(checks.subjectType, 'shipment'),
            eq(checks.status, 'open'),
            inArray(checks.result, ['fail', 'warn']),
            inArray(
              checks.subjectId,
              flaggedRows.map((r) => r.id),
            ),
          ),
        )
    : [];
  const [docs] = await database
    .select({
      required: sql<number>`count(*) filter (where ${documentRequirements.status} <> 'waived')::int`,
      received: sql<number>`count(*) filter (where ${documentRequirements.status} in ('received', 'verified'))::int`,
    })
    .from(documentRequirements)
    .innerJoin(
      shipments,
      and(eq(shipments.id, documentRequirements.shipmentId), eq(shipments.tenantId, scope.tenantId)),
    )
    .where(tenantWhere(scope, documentRequirements.tenantId, inArray(shipments.stage, ACTIVE_STAGES)));
  const sea = Number(counts?.arrivingSea ?? 0);
  const air = Number(counts?.arrivingAir ?? 0);
  const road = Number(counts?.arrivingRoad ?? 0);
  const flagged = Number(counts?.flagged ?? 0);
  const mismatches = mismatchRows.length;
  const required = Number(docs?.required ?? 0);
  return {
    active: counts?.active ?? 0,
    arriving: { total: sea + air + road, sea, air, road },
    departing: Number(counts?.departing ?? 0),
    documentsCompletePercent:
      required > 0 ? Math.round((Number(docs?.received ?? 0) / required) * 100) : null,
    needAttention: { total: flagged, missingDocuments: flagged - mismatches, mismatches },
  };
}

/** Customers that have active shipments, for the customer filter. */
export async function customerOptions(scope: TenantDb) {
  return unwrap(scope)
    .selectDistinct({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .innerJoin(
      shipments,
      and(eq(shipments.customerId, organizations.id), eq(shipments.tenantId, scope.tenantId)),
    )
    .where(tenantWhere(scope, organizations.tenantId, inArray(shipments.stage, ACTIVE_STAGES)))
    .orderBy(asc(organizations.name));
}

/**
 * Everything the shipment page shows, or null when the ref is not one of this tenant's shipments.
 * `emailLimit` caps the linked emails listed (the overview shows the latest 3, the Emails tab more).
 */
export async function detail(
  scope: TenantDb,
  ref: string,
  options: { now: Date; timeZone: string; emailLimit?: number },
) {
  const database = unwrap(scope);
  const [shipment] = await database
    .select()
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.ref, ref.trim().toUpperCase())))
    .limit(1);
  if (!shipment) return null;

  const partyIds = [
    shipment.customerId,
    shipment.shipperId,
    shipment.consigneeId,
    shipment.carrierId,
    shipment.partnerAgentId,
  ].filter((v): v is string => Boolean(v));
  const [parties, reqRows, docRows, emailCount, emailRows, pending, financials, events, f] =
    await Promise.all([
      partyIds.length
        ? database
            .select({ id: organizations.id, name: organizations.name })
            .from(organizations)
            .where(tenantWhere(scope, organizations.tenantId, inArray(organizations.id, partyIds)))
        : Promise.resolve([]),
      database
        .select()
        .from(documentRequirements)
        .where(
          tenantWhere(scope, documentRequirements.tenantId, eq(documentRequirements.shipmentId, shipment.id)),
        )
        .orderBy(asc(documentRequirements.createdAt), asc(documentRequirements.label)),
      database
        .select({
          id: documents.id,
          docType: documents.docType,
          status: documents.status,
          extracted: documents.extracted,
          receivedAt: documents.createdAt,
          fileId: documents.fileId,
          fromName: messages.fromName,
        })
        .from(documents)
        .leftJoin(messages, and(eq(messages.id, documents.messageId), eq(messages.tenantId, scope.tenantId)))
        .where(
          tenantWhere(
            scope,
            documents.tenantId,
            eq(documents.shipmentId, shipment.id),
            isNull(documents.supersededById),
          ),
        )
        .orderBy(asc(documents.createdAt)),
      database
        .select({ n: count() })
        .from(messages)
        .where(
          tenantWhere(
            scope,
            messages.tenantId,
            eq(messages.shipmentId, shipment.id),
            eq(messages.direction, 'inbound'),
          ),
        ),
      database
        .select({
          id: messages.id,
          subject: messages.subject,
          summary: messages.summary,
          fromName: messages.fromName,
          receivedAt: messages.receivedAt,
        })
        .from(messages)
        .where(
          tenantWhere(
            scope,
            messages.tenantId,
            eq(messages.shipmentId, shipment.id),
            eq(messages.direction, 'inbound'),
          ),
        )
        .orderBy(desc(messages.receivedAt))
        .limit(options.emailLimit ?? 3),
      database
        .select({
          id: approvals.id,
          kind: approvals.kind,
          crewRoleKey: approvals.crewRoleKey,
          title: approvals.title,
          payload: approvals.payload,
          evidence: approvals.evidence,
          createdAt: approvals.createdAt,
        })
        .from(approvals)
        .where(
          tenantWhere(
            scope,
            approvals.tenantId,
            eq(approvals.shipmentId, shipment.id),
            eq(approvals.status, 'pending'),
          ),
        )
        .orderBy(asc(approvals.createdAt)),
      database
        .select()
        .from(shipmentFinancials)
        .where(
          tenantWhere(scope, shipmentFinancials.tenantId, eq(shipmentFinancials.shipmentId, shipment.id)),
        )
        .limit(1),
      database
        .select({
          id: shipmentEvents.id,
          kind: shipmentEvents.kind,
          title: shipmentEvents.title,
          body: shipmentEvents.body,
          actorType: shipmentEvents.actorType,
          actorRoleKey: shipmentEvents.actorRoleKey,
          occurredAt: shipmentEvents.occurredAt,
        })
        .from(shipmentEvents)
        .where(tenantWhere(scope, shipmentEvents.tenantId, eq(shipmentEvents.shipmentId, shipment.id)))
        .orderBy(desc(shipmentEvents.occurredAt))
        .limit(100),
      facts(scope, [shipment.id]),
    ]);

  const attachmentRows = emailRows.length
    ? await database
        .select({ messageId: files.messageId, n: count() })
        .from(files)
        .where(
          tenantWhere(
            scope,
            files.tenantId,
            inArray(
              files.messageId,
              emailRows.map((e) => e.id),
            ),
          ),
        )
        .groupBy(files.messageId)
    : [];
  const attachments = new Map(attachmentRows.map((r) => [r.messageId, r.n]));
  const nameOf = (id: string | null) => parties.find((p) => p.id === id)?.name ?? null;
  const docById = new Map(docRows.map((d) => [d.id, d]));
  const requirements = [...reqRows]
    .sort((x, y) => documentOrder(x.docType, x.isDraft) - documentOrder(y.docType, y.isDraft))
    .map((r) => {
      const doc = r.documentId ? docById.get(r.documentId) : undefined;
      return {
        id: r.id,
        docType: r.docType,
        isDraft: r.isDraft,
        label: r.label,
        status: r.status,
        requiredForStage: r.requiredForStage,
        dueAt: r.dueAt,
        lastChasedAt: r.lastChasedAt,
        documentId: doc?.id ?? null,
        fileId: doc?.fileId ?? null,
        line: requirementLine(
          r,
          doc
            ? {
                status: doc.status,
                extracted: doc.extracted,
                receivedAt: doc.receivedAt,
                fromName: doc.fromName,
              }
            : null,
          options.now,
          options.timeZone,
        ),
      };
    });
  const usedDocs = new Set(reqRows.map((r) => r.documentId).filter(Boolean));
  const base: Base = {
    id: shipment.id,
    ref: shipment.ref,
    stage: shipment.stage,
    statusFlag: shipment.statusFlag,
    mode: shipment.mode,
    direction: shipment.direction,
    containers: shipment.containers,
    packageType: shipment.packageType,
    customerId: shipment.customerId,
    customerName: nameOf(shipment.customerId),
    destinationCode: shipment.destinationCode,
    originName: shipment.originName,
    destinationName: shipment.destinationName,
    etd: shipment.etd,
    eta: shipment.eta,
    atd: shipment.atd,
    ata: shipment.ata,
    readyAt: shipment.readyAt,
    currentLocation: shipment.currentLocation,
    carrierId: shipment.carrierId,
  };
  const row = toRow(base, f, options.now, options.timeZone);
  const milestones = f.milestones.get(shipment.id) ?? [];
  return {
    shipment,
    row,
    parties: {
      customer: nameOf(shipment.customerId),
      shipper: nameOf(shipment.shipperId),
      consignee: nameOf(shipment.consigneeId),
      carrier: nameOf(shipment.carrierId),
      partner: nameOf(shipment.partnerAgentId),
    },
    requirements,
    otherDocuments: docRows
      .filter((d) => !usedDocs.has(d.id))
      .map((d) => ({
        id: d.id,
        docType: d.docType,
        fromName: d.fromName,
        receivedAt: d.receivedAt,
        fileId: d.fileId,
      })),
    emails: {
      count: emailCount[0]?.n ?? 0,
      latest: emailRows.map((e) => ({ ...e, attachments: attachments.get(e.id) ?? 0 })),
    },
    pendingApprovals: pending,
    financials: financials[0] ?? null,
    events,
    /** Transport milestones, oldest first (FEATURES-WOW §6.3), and the containers' free-time clocks. */
    milestones,
    clocks:
      f.tracking && milestones.length > 0
        ? clocksFromFacts({
            containers: shipment.containers.map((c) => c.number).filter(Boolean),
            customerId: shipment.customerId,
            carrierId: shipment.carrierId,
            milestones,
            destination: { code: shipment.destinationCode, name: shipment.destinationName },
            notice: f.notices.get(shipment.id) ?? null,
            tracking: f.tracking,
            now: options.now,
            timeZone: options.timeZone,
          })
        : [],
    journey: journeySteps(
      {
        ...base,
        bookedAt: shipment.bookedAt,
        carrierName: nameOf(shipment.carrierId),
        deliveryPlace: shipment.deliveryPlace,
        requirements: f.requirements.get(shipment.id) ?? [],
        now: options.now,
      },
      options.timeZone,
    ),
  };
}

export type ShipmentDetail = NonNullable<Awaited<ReturnType<typeof detail>>>;
