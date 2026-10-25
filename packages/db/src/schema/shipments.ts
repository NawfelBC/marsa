import {
  ACTOR_TYPES,
  DOC_TYPES,
  MODES,
  REQUIREMENT_STATUSES,
  SHIPMENT_DIRECTIONS,
  SHIPMENT_EVENT_KINDS,
  SHIPMENT_STAGES,
  STATUS_FLAGS,
  type ActorType,
  type ContainerType,
  type DocType,
  type Mode,
  type RequirementStatus,
  type ShipmentDirection,
  type ShipmentEventKind,
  type ShipmentStage,
  type StatusFlag,
} from '@marsa/core/enums';
import type { CrewRoleKey } from '@marsa/core/crew';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, measure, ts, updatedAt } from './columns';
import { messages } from './communication';
import { documents } from './documents';
import { organizations } from './parties';
import { tenants, users } from './tenancy';

export interface ContainerLine {
  number: string;
  type: ContainerType | string;
  seal?: string | null;
  weightKg?: number | null;
}

/** One forwarder job/file (KCS-10318). Stage and status flag are separate (03 §6). */
export const shipments = pgTable(
  'shipments',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    ref: text().notNull(),
    mode: text().$type<Mode>().notNull(),
    direction: text().$type<ShipmentDirection>().notNull(),
    stage: text().$type<ShipmentStage>().notNull().default('booked'),
    statusFlag: text().$type<StatusFlag>().notNull().default('ok'),
    /** Short location text for road key dates ("Batha border"). */
    currentLocation: text(),
    customerId: uuid().references(() => organizations.id),
    shipperId: uuid().references(() => organizations.id),
    consigneeId: uuid().references(() => organizations.id),
    carrierId: uuid().references(() => organizations.id),
    partnerAgentId: uuid().references(() => organizations.id),
    originCode: text(),
    originName: text(),
    destinationCode: text(),
    destinationName: text(),
    viaCode: text(),
    deliveryPlace: text(),
    bookedAt: ts(),
    /** When the cargo is ready (from the quote request); the key date while quoted. */
    readyAt: ts(),
    etd: ts(),
    eta: ts(),
    atd: ts(),
    ata: ts(),
    bookingNo: text(),
    mblNo: text(),
    hblNo: text(),
    awbNo: text(),
    hawbNo: text(),
    containers: jsonb().$type<ContainerLine[]>().notNull().default([]),
    /** Normalised references (uppercase, no spaces/dashes) for matching and search. */
    refsNormalized: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    pieces: integer(),
    packageType: text(),
    grossWeightKg: measure(),
    volumeCbm: measure(),
    chargeableWeightKg: measure(),
    commodity: text(),
    hsCodes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    incoterm: text(),
    isHazardous: boolean().notNull().default(false),
    isInsured: boolean().notNull().default(false),
    isRegulated: boolean().notNull().default(false),
    weBookedMainFreight: boolean().notNull().default(true),
    assignedUserId: uuid().references(() => users.id),
    quoteId: uuid(),
    tmsRef: text(),
    closedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('shipments_ref_uq').on(t.tenantId, t.ref),
    index('shipments_stage_idx').on(t.tenantId, t.stage),
    index('shipments_flag_idx').on(t.tenantId, t.statusFlag),
    index('shipments_customer_idx').on(t.tenantId, t.customerId),
    index('shipments_eta_idx').on(t.tenantId, t.eta),
    index('shipments_etd_idx').on(t.tenantId, t.etd),
    index('shipments_refs_idx').using('gin', t.refsNormalized),
    index('shipments_ref_trgm').using('gin', sql`${t.ref} gin_trgm_ops`),
    enumCheck('shipments_mode_check', t.mode, MODES),
    enumCheck('shipments_direction_check', t.direction, SHIPMENT_DIRECTIONS),
    enumCheck('shipments_stage_check', t.stage, SHIPMENT_STAGES),
    enumCheck('shipments_flag_check', t.statusFlag, STATUS_FLAGS),
  ],
);

/** Shipment timeline. */
export const shipmentEvents = pgTable(
  'shipment_events',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    kind: text().$type<ShipmentEventKind>().notNull(),
    title: text().notNull(),
    /** For `stage_changed`: the stage the shipment moved to (the brief's "3 delivered"). */
    toStage: text().$type<ShipmentStage>(),
    body: text(),
    actorType: text().$type<ActorType>().notNull(),
    actorUserId: uuid().references(() => users.id),
    actorRoleKey: text().$type<CrewRoleKey>(),
    messageId: uuid().references(() => messages.id),
    documentId: uuid(),
    approvalId: uuid(),
    occurredAt: ts().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index('shipment_events_shipment_idx').on(t.tenantId, t.shipmentId, t.occurredAt),
    // One event of a kind per email and shipment, however often processing runs (02 §4.5).
    uniqueIndex('shipment_events_message_uq')
      .on(t.tenantId, t.messageId, t.shipmentId, t.kind)
      .where(sql`${t.messageId} is not null`),
    // One "received" event per document and shipment, however often extraction runs.
    uniqueIndex('shipment_events_document_uq')
      .on(t.tenantId, t.documentId, t.shipmentId, t.kind)
      .where(sql`${t.documentId} is not null`),
    enumCheck('shipment_events_kind_check', t.kind, SHIPMENT_EVENT_KINDS),
    enumCheck('shipment_events_actor_check', t.actorType, ACTOR_TYPES),
  ],
);

/** What each shipment needs (generated from the requirement templates; editable per shipment). */
export const documentRequirements = pgTable(
  'document_requirements',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    docType: text().$type<DocType>().notNull(),
    alsoAccepts: text()
      .array()
      .$type<DocType[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    isDraft: boolean(),
    label: text().notNull(),
    requiredForStage: text().$type<ShipmentStage>().notNull(),
    dueAt: ts(),
    status: text().$type<RequirementStatus>().notNull().default('missing'),
    documentId: uuid().references((): AnyPgColumn => documents.id),
    lastChasedAt: ts(),
    chaseCount: integer().notNull().default(0),
    /** "Will send tomorrow": no chase before this (02 §3.3 edge case). */
    snoozedUntil: ts(),
    /** When a person was asked to take over after three chases (sent once). */
    escalatedAt: ts(),
    waivedBy: uuid().references(() => users.id),
    waivedReason: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('document_requirements_shipment_idx').on(t.tenantId, t.shipmentId),
    index('document_requirements_status_idx').on(t.tenantId, t.status, t.dueAt),
    enumCheck('document_requirements_doc_type_check', t.docType, DOC_TYPES),
    enumCheck('document_requirements_stage_check', t.requiredForStage, SHIPMENT_STAGES),
    enumCheck('document_requirements_status_check', t.status, REQUIREMENT_STATUSES),
  ],
);
