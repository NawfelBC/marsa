import {
  MILESTONE_CLASSIFIERS,
  MILESTONE_KINDS,
  MILESTONE_SOURCES,
  type MilestoneClassifier,
  type MilestoneKind,
  type MilestoneSource,
} from '@marsa/core/tracking';
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts } from './columns';
import { messages } from './communication';
import { documents } from './documents';
import { shipments } from './shipments';
import { tenants } from './tenancy';

/**
 * Transport milestones on the DCSA vocabulary (FEATURES-WOW §6.1), one row per reported event, from the
 * emails and documents Marsa reads. Reports that agree share a dedup key (one row); reports that
 * disagree are all kept, and code picks the one to act on (document over email, then newer).
 */
export const transportEvents = pgTable(
  'transport_events',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    containerNumber: text(),
    kind: text().$type<MilestoneKind>().notNull(),
    classifier: text().$type<MilestoneClassifier>().notNull(),
    eventAt: ts().notNull(),
    /** The source gave a date without a time (shown as a date, deduplicated by day). */
    dateOnly: boolean().notNull().default(false),
    locationCode: text(),
    locationName: text(),
    vessel: text(),
    voyage: text(),
    flight: text(),
    source: text().$type<MilestoneSource>().notNull(),
    messageId: uuid().references(() => messages.id),
    documentId: uuid().references(() => documents.id),
    /** The words the event was read from ({ quote, page }). */
    evidence: jsonb().$type<{ quote: string; page?: number | null }>().notNull(),
    /** When the source arrived: the newer report wins a conflict between equals. */
    receivedAt: ts().notNull(),
    dedupKey: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('transport_events_dedup_uq').on(t.tenantId, t.dedupKey),
    index('transport_events_shipment_idx').on(t.tenantId, t.shipmentId, t.eventAt),
    enumCheck('transport_events_kind_check', t.kind, MILESTONE_KINDS),
    enumCheck('transport_events_classifier_check', t.classifier, MILESTONE_CLASSIFIERS),
    enumCheck('transport_events_source_check', t.source, MILESTONE_SOURCES),
  ],
);

/** One row per free-time alert sent (container, clock, threshold): never sent twice. */
export const freeTimeAlerts = pgTable(
  'free_time_alerts',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    shipmentId: uuid()
      .notNull()
      .references(() => shipments.id),
    containerNumber: text().notNull(),
    clock: text().$type<'demurrage' | 'detention'>().notNull(),
    /** Days left when sent (3, 1, 0), or -1 for "free time unknown". */
    threshold: integer().notNull(),
    approvalId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('free_time_alerts_uq').on(t.tenantId, t.shipmentId, t.containerNumber, t.clock, t.threshold),
    enumCheck('free_time_alerts_clock_check', t.clock, ['demurrage', 'detention']),
  ],
);
