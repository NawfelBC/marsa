import type { Mode, ShipmentDirection, ShipmentStage, StatusFlag } from '@marsa/core/enums';
import { generateRequirements } from '@marsa/core/requirements';
import { asc, eq } from 'drizzle-orm';
import { withAudit } from '../audit';
import { nextSequenceValue } from '../sequences';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  documentRequirements,
  organizations,
  shipmentEvents,
  shipments,
  type ContainerLine,
} from '../schema';
import { getRules, getTenant } from './tenants';

export type Shipment = typeof shipments.$inferSelect;

/** Uppercase, no spaces/dashes/dots: the form references are matched and searched in (02 §3.1). */
export function normalizeRef(value: string): string {
  return value.toUpperCase().replace(/[\s\-./]/g, '');
}

export interface ShipmentInput {
  ref?: string;
  mode: Mode;
  direction: ShipmentDirection;
  stage?: ShipmentStage;
  statusFlag?: StatusFlag;
  customerId?: string | null;
  shipperId?: string | null;
  consigneeId?: string | null;
  carrierId?: string | null;
  partnerAgentId?: string | null;
  originCode?: string | null;
  originName?: string | null;
  destinationCode?: string | null;
  destinationName?: string | null;
  bookedAt?: Date | null;
  etd?: Date | null;
  eta?: Date | null;
  atd?: Date | null;
  ata?: Date | null;
  bookingNo?: string | null;
  mblNo?: string | null;
  hblNo?: string | null;
  awbNo?: string | null;
  hawbNo?: string | null;
  containers?: ContainerLine[];
  pieces?: number | null;
  packageType?: string | null;
  grossWeightKg?: number | null;
  volumeCbm?: number | null;
  commodity?: string | null;
  incoterm?: string | null;
  isHazardous?: boolean;
  isInsured?: boolean;
  weBookedMainFreight?: boolean;
  currentLocation?: string | null;
  /** The won quote it was booked from. */
  quoteId?: string | null;
}

/** First shipment number for a tenant without history (KCS-10001). */
export const SHIPMENT_SEQUENCE_START = 10001;

/**
 * Creates a shipment (and its "created" timeline event). With `generateRequirements`, its document
 * requirements come from the country templates (03 §8), using the customer's rules.
 */
export async function createShipment(
  scope: TenantDb,
  input: ShipmentInput,
  options: { generateRequirements?: boolean } = {},
): Promise<Shipment> {
  // Stored uppercase, the form getShipmentByRef looks up.
  const ref =
    input.ref?.trim().toUpperCase() ??
    `${(await getTenant(scope)).refPrefix}-${await nextSequenceValue(scope, 'shipment', SHIPMENT_SEQUENCE_START)}`;
  const containers = input.containers ?? [];
  const refsNormalized = [
    ref,
    input.bookingNo,
    input.mblNo,
    input.hblNo,
    input.awbNo,
    input.hawbNo,
    ...containers.map((c) => c.number),
  ]
    .filter((v): v is string => Boolean(v))
    .map(normalizeRef);
  return withAudit(
    scope,
    (s: Shipment) => ({
      action: 'shipment.created',
      summary: `Created shipment ${s.ref}`,
      subjectType: 'shipment',
      subjectId: s.id,
    }),
    async (tx) => {
      const [row] = await unwrap(tx)
        .insert(shipments)
        .values({
          ...input,
          ref,
          containers,
          refsNormalized: [...new Set(refsNormalized)],
          tenantId: scope.tenantId,
        })
        .returning();
      await unwrap(tx)
        .insert(shipmentEvents)
        .values({
          tenantId: scope.tenantId,
          shipmentId: row!.id,
          kind: 'created',
          title: `Shipment ${ref} created`,
          actorType: scope.ctx.actor.type === 'crew' ? 'crew' : scope.ctx.actor.userId ? 'user' : 'system',
          actorUserId: scope.ctx.actor.userId,
          actorRoleKey: scope.ctx.actor.crewRoleKey ?? null,
          occurredAt: input.bookedAt ?? new Date(),
        });
      if (options.generateRequirements) {
        const customer = input.customerId
          ? (
              await unwrap(tx)
                .select({ flags: organizations.flags })
                .from(organizations)
                .where(tenantWhere(tx, organizations.tenantId, eq(organizations.id, input.customerId)))
            )[0]
          : undefined;
        // The tenant's own templates (Settings › Documents), defaulting to the country pack.
        const rules = await getRules(tx);
        const generated = generateRequirements(
          {
            mode: row!.mode,
            direction: row!.direction,
            stage: row!.stage,
            isInsured: row!.isInsured,
            isRegulated: row!.isRegulated,
            weBookedMainFreight: row!.weBookedMainFreight,
            requiresCertificateOfOrigin: customer?.flags.requiresCertificateOfOrigin === true,
            originCode: row!.originCode,
            bookedAt: row!.bookedAt,
            etd: row!.etd,
            eta: row!.eta,
            ata: row!.ata,
          },
          rules.documents.requirementTemplates,
        );
        if (generated.length > 0) {
          await unwrap(tx)
            .insert(documentRequirements)
            .values(generated.map((g) => ({ ...g, tenantId: tx.tenantId, shipmentId: row!.id })));
        }
      }
      return row!;
    },
  );
}

export async function getShipmentByRef(scope: TenantDb, ref: string): Promise<Shipment | null> {
  const rows = await unwrap(scope)
    .select()
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.ref, ref.trim().toUpperCase())))
    .limit(1);
  return rows[0] ?? null;
}

export async function getShipment(scope: TenantDb, id: string): Promise<Shipment | null> {
  const rows = await unwrap(scope)
    .select()
    .from(shipments)
    .where(tenantWhere(scope, shipments.tenantId, eq(shipments.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function listShipments(
  scope: TenantDb,
  filter: { stage?: ShipmentStage } = {},
): Promise<Shipment[]> {
  return unwrap(scope)
    .select()
    .from(shipments)
    .where(
      tenantWhere(scope, shipments.tenantId, filter.stage ? eq(shipments.stage, filter.stage) : undefined),
    )
    .orderBy(asc(shipments.ref));
}

export async function listShipmentEvents(scope: TenantDb, shipmentId: string) {
  return unwrap(scope)
    .select()
    .from(shipmentEvents)
    .where(tenantWhere(scope, shipmentEvents.tenantId, eq(shipmentEvents.shipmentId, shipmentId)))
    .orderBy(asc(shipmentEvents.occurredAt));
}
