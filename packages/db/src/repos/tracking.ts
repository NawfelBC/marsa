import type { ShipmentStage } from '@marsa/core/enums';
import { dedupKey, type Milestone, type StoredMilestone } from '@marsa/core/tracking';
import { and, asc, desc, eq, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals, documents, freeTimeAlerts, shipmentEvents, shipments, transportEvents } from '../schema';

// Transport milestones and free-time alerts (FEATURES-WOW §6). Every query is tenant-scoped. What a
// milestone means for the shipment (dates, stage) is decided in @marsa/core/tracking; this only stores.

export interface StoredRow extends StoredMilestone {
  id: string;
  shipmentId: string;
  messageId: string | null;
  documentId: string | null;
}

type Row = typeof transportEvents.$inferSelect;

const toStored = (r: Row): StoredRow => ({
  id: r.id,
  shipmentId: r.shipmentId,
  kind: r.kind,
  classifier: r.classifier,
  at: r.eventAt,
  dateOnly: r.dateOnly,
  source: r.source,
  locationCode: r.locationCode,
  locationName: r.locationName,
  containerNumber: r.containerNumber,
  vessel: r.vessel,
  voyage: r.voyage,
  flight: r.flight,
  evidence: r.evidence,
  receivedAt: r.receivedAt,
  messageId: r.messageId,
  documentId: r.documentId,
});

/**
 * Stores reported milestones; a report the shipment already has (same dedup key) is not stored again.
 * Returns the ones that were new.
 */
export async function recordMilestones(
  scope: TenantDb,
  input: {
    shipmentId: string;
    milestones: Milestone[];
    receivedAt: Date;
    messageId?: string | null;
    documentId?: string | null;
  },
): Promise<StoredRow[]> {
  if (input.milestones.length === 0) return [];
  const rows = await unwrap(scope)
    .insert(transportEvents)
    .values(
      input.milestones.map((m) => ({
        tenantId: scope.tenantId,
        shipmentId: input.shipmentId,
        containerNumber: m.containerNumber,
        kind: m.kind,
        classifier: m.classifier,
        eventAt: m.at,
        dateOnly: m.dateOnly,
        locationCode: m.locationCode,
        locationName: m.locationName,
        vessel: m.vessel,
        voyage: m.voyage,
        flight: m.flight,
        source: m.source,
        messageId: input.messageId ?? null,
        documentId: input.documentId ?? null,
        evidence: m.evidence,
        receivedAt: input.receivedAt,
        dedupKey: dedupKey(input.shipmentId, m),
      })),
    )
    .onConflictDoNothing()
    .returning();
  return rows.map(toStored);
}

/** Every milestone of a shipment, oldest event first. */
export async function milestonesOf(scope: TenantDb, shipmentId: string): Promise<StoredRow[]> {
  const rows = await unwrap(scope)
    .select()
    .from(transportEvents)
    .where(tenantWhere(scope, transportEvents.tenantId, eq(transportEvents.shipmentId, shipmentId)))
    .orderBy(asc(transportEvents.eventAt), asc(transportEvents.createdAt));
  return rows.map(toStored);
}

/** Milestones of many shipments at once (lists, the map, Home), grouped by shipment. */
export async function milestonesFor(
  scope: TenantDb,
  shipmentIds: string[],
): Promise<Map<string, StoredRow[]>> {
  const out = new Map<string, StoredRow[]>();
  if (shipmentIds.length === 0) return out;
  const rows = await unwrap(scope)
    .select()
    .from(transportEvents)
    .where(tenantWhere(scope, transportEvents.tenantId, inArray(transportEvents.shipmentId, shipmentIds)))
    .orderBy(asc(transportEvents.eventAt));
  for (const r of rows) out.set(r.shipmentId, [...(out.get(r.shipmentId) ?? []), toStored(r)]);
  return out;
}

/**
 * Writes what the milestones changed on the shipment, with its timeline: one "transport milestone" entry
 * per source (email or document), and a stage change when the stage moved.
 */
export async function applyMilestones(
  scope: TenantDb,
  input: {
    shipmentId: string;
    update: { stage?: ShipmentStage; eta?: Date | null; atd?: Date | null; ata?: Date | null };
    timeline: { title: string; body: string | null; occurredAt: Date } | null;
    messageId?: string | null;
    documentId?: string | null;
    actorRoleKey: 'operations_coordinator' | 'shipment_controller';
  },
): Promise<void> {
  await inTransaction(scope, async (tx) => {
    const db = unwrap(tx);
    if (Object.keys(input.update).length > 0)
      await db
        .update(shipments)
        .set(input.update)
        .where(tenantWhere(tx, shipments.tenantId, eq(shipments.id, input.shipmentId)));
    const base = {
      tenantId: tx.tenantId,
      shipmentId: input.shipmentId,
      actorType: 'crew' as const,
      actorRoleKey: input.actorRoleKey,
    };
    if (input.timeline)
      await db
        .insert(shipmentEvents)
        .values({
          ...base,
          kind: 'transport_milestone',
          title: input.timeline.title,
          body: input.timeline.body,
          messageId: input.messageId ?? null,
          documentId: input.documentId ?? null,
          occurredAt: input.timeline.occurredAt,
        })
        .onConflictDoNothing();
    if (input.update.stage)
      await db.insert(shipmentEvents).values({
        ...base,
        kind: 'stage_changed',
        title: `Stage: ${input.update.stage.replace(/_/g, ' ')}`,
        toStage: input.update.stage,
        occurredAt: input.timeline?.occurredAt ?? new Date(),
      });
  });
}

type NoticeFacts = {
  documentId: string;
  freeTimeDays: number | null;
  charges: Array<{ description: string | null; amount: number | null; currency: string | null }>;
};

function noticeFacts(id: string, extracted: unknown): NoticeFacts {
  const e = (extracted ?? {}) as Record<string, unknown>;
  const val = (f: unknown) =>
    f && typeof f === 'object' && 'value' in f ? (f as { value: unknown }).value : null;
  const free = val(e.freeTimeDays);
  const charges = Array.isArray(e.charges) ? (e.charges as Array<Record<string, unknown>>) : [];
  return {
    documentId: id,
    freeTimeDays: typeof free === 'number' ? free : null,
    charges: charges.map((c) => ({
      description: typeof val(c.description) === 'string' ? (val(c.description) as string) : null,
      amount: typeof val(c.amount) === 'number' ? (val(c.amount) as number) : null,
      currency: typeof val(c.currency) === 'string' ? (val(c.currency) as string) : null,
    })),
  };
}

/** The newest arrival notice of each shipment (lists and Home read free time for many at once). */
export async function arrivalNoticeFactsFor(
  scope: TenantDb,
  shipmentIds: string[],
): Promise<Map<string, NoticeFacts>> {
  if (shipmentIds.length === 0) return new Map();
  const rows = await unwrap(scope)
    .selectDistinctOn([documents.shipmentId], {
      id: documents.id,
      shipmentId: documents.shipmentId,
      extracted: documents.extracted,
    })
    .from(documents)
    .where(
      tenantWhere(
        scope,
        documents.tenantId,
        inArray(documents.shipmentId, shipmentIds),
        eq(documents.docType, 'arrival_notice'),
        isNotNull(documents.extracted),
      ),
    )
    .orderBy(documents.shipmentId, desc(documents.createdAt));
  return new Map(rows.map((r) => [r.shipmentId!, noticeFacts(r.id, r.extracted)]));
}

/** The newest arrival notice's free days and charges on a shipment (its extraction, with evidence). */
export async function arrivalNoticeFacts(scope: TenantDb, shipmentId: string): Promise<NoticeFacts | null> {
  const [doc] = await unwrap(scope)
    .select({ id: documents.id, extracted: documents.extracted })
    .from(documents)
    .where(
      tenantWhere(
        scope,
        documents.tenantId,
        eq(documents.shipmentId, shipmentId),
        eq(documents.docType, 'arrival_notice'),
        isNotNull(documents.extracted),
      ),
    )
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return doc ? noticeFacts(doc.id, doc.extracted) : null;
}

/** Active sea shipments with a discharge or gate-out reported: the ones whose clocks can run. */
export async function freeTimeCandidates(scope: TenantDb): Promise<string[]> {
  const rows = await unwrap(scope)
    .selectDistinct({ id: transportEvents.shipmentId })
    .from(transportEvents)
    .innerJoin(shipments, eq(shipments.id, transportEvents.shipmentId))
    .where(
      tenantWhere(
        scope,
        transportEvents.tenantId,
        inArray(transportEvents.kind, ['discharged', 'gate_out']),
        eq(transportEvents.classifier, 'actual'),
        notInArray(shipments.stage, ['closed', 'cancelled']),
        ne(shipments.mode, 'air'),
      ),
    );
  return rows.map((r) => r.id);
}

/** Thresholds already alerted for a shipment, by container and clock ("MSCU1:demurrage" → [3, 1]). */
export async function alertsSent(scope: TenantDb, shipmentId: string): Promise<Map<string, number[]>> {
  const rows = await unwrap(scope)
    .select()
    .from(freeTimeAlerts)
    .where(tenantWhere(scope, freeTimeAlerts.tenantId, eq(freeTimeAlerts.shipmentId, shipmentId)));
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const key = `${r.containerNumber}:${r.clock}`;
    out.set(key, [...(out.get(key) ?? []), r.threshold]);
  }
  return out;
}

/** Claims an alert (true once per container, clock and threshold, however often the scan runs). */
export async function claimAlert(
  scope: TenantDb,
  input: { shipmentId: string; containerNumber: string; clock: 'demurrage' | 'detention'; threshold: number },
): Promise<string | null> {
  const [row] = await unwrap(scope)
    .insert(freeTimeAlerts)
    .values({ tenantId: scope.tenantId, ...input })
    .onConflictDoNothing()
    .returning({ id: freeTimeAlerts.id });
  return row?.id ?? null;
}

/** Links the customer draft to the alert that caused it. */
export async function setAlertApproval(scope: TenantDb, alertId: string, approvalId: string): Promise<void> {
  await unwrap(scope)
    .update(freeTimeAlerts)
    .set({ approvalId })
    .where(tenantWhere(scope, freeTimeAlerts.tenantId, eq(freeTimeAlerts.id, alertId)));
}

/** Free-time alerts sent in a period (Results: warnings and what came of them). */
export async function alertsBetween(scope: TenantDb, period: { start: Date; end: Date }) {
  return unwrap(scope)
    .select({
      id: freeTimeAlerts.id,
      shipmentId: freeTimeAlerts.shipmentId,
      ref: shipments.ref,
      containerNumber: freeTimeAlerts.containerNumber,
      clock: freeTimeAlerts.clock,
      threshold: freeTimeAlerts.threshold,
      createdAt: freeTimeAlerts.createdAt,
      /** The customer note's approval, when one was drafted: what Results may say happened. */
      approvalStatus: approvals.status,
    })
    .from(freeTimeAlerts)
    .innerJoin(shipments, eq(shipments.id, freeTimeAlerts.shipmentId))
    .leftJoin(
      approvals,
      and(eq(approvals.id, freeTimeAlerts.approvalId), eq(approvals.tenantId, freeTimeAlerts.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        freeTimeAlerts.tenantId,
        sql`${freeTimeAlerts.createdAt} >= ${period.start.toISOString()}::timestamptz`,
        sql`${freeTimeAlerts.createdAt} < ${period.end.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(desc(freeTimeAlerts.createdAt));
}

/** A slipping arrival needs a person: an "ok" shipment becomes "attention" (a worse flag is kept). */
export async function flagForDelay(scope: TenantDb, shipmentId: string, now: Date): Promise<void> {
  await unwrap(scope)
    .update(shipments)
    .set({ statusFlag: 'attention', updatedAt: now })
    .where(
      tenantWhere(scope, shipments.tenantId, eq(shipments.id, shipmentId), eq(shipments.statusFlag, 'ok')),
    );
}

/** Ports, dates and stage of shipments (the map places each one between its two ports; Home draws its line). */
export async function mapShipments(scope: TenantDb, ids: string[]) {
  if (ids.length === 0) return [];
  return unwrap(scope)
    .select({
      id: shipments.id,
      stage: shipments.stage,
      originCode: shipments.originCode,
      destinationCode: shipments.destinationCode,
      currentLocation: shipments.currentLocation,
      readyAt: shipments.readyAt,
      etd: shipments.etd,
      eta: shipments.eta,
      atd: shipments.atd,
      ata: shipments.ata,
    })
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, inArray(shipments.id, ids)));
}
