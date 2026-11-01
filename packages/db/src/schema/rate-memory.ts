import {
  IMPORT_SOURCES,
  IMPORT_STATUSES,
  MODES,
  OBSERVATION_KINDS,
  OBSERVATION_SOURCE_KINDS,
  OBSERVATION_STATUSES,
  RATE_UNITS,
  type ImportSource,
  type ImportStatus,
  type Mode,
  type ObservationKind,
  type ObservationSourceKind,
  type ObservationStatus,
  type RateUnit,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, pgTable, real, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, money, ts, updatedAt } from './columns';
import { files, messages } from './communication';
import { organizations } from './parties';
import { rates, type RateSurcharge } from './sales';
import { connections, mailboxes, tenants, users } from './tenancy';

// Rate memory (M14): past emails read once for the prices in them. An import is one run over a mailbox's
// history or one uploaded export; an observation is one price seen in one email, evidence until a person
// confirms it.

export interface ImportCursor {
  /** Per folder: the provider's next page, or null once the folder is read to the window's start. */
  inbox?: string | null;
  sent?: string | null;
  done?: Array<'inbox' | 'sent'>;
  /** Uploads: the next entry of the archive to read, and how many it holds. */
  next?: number;
  total?: number;
  /** Uploads: who sent the archive's Sent folder (the forwarder's own addresses), read on the first page. */
  sentBy?: string[];
}

export interface ImportError {
  at: string;
  message: string;
  /** The file or message it concerns, when there is one. */
  item?: string | null;
}

export const imports = pgTable(
  'imports',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    source: text().$type<ImportSource>().notNull(),
    status: text().$type<ImportStatus>().notNull().default('running'),
    connectionId: uuid()
      .notNull()
      .references(() => connections.id),
    mailboxId: uuid().references(() => mailboxes.id),
    /** The uploaded archive (upload imports). */
    fileId: uuid().references(() => files.id),
    filename: text(),
    days: integer().notNull(),
    cursor: jsonb().$type<ImportCursor>().notNull().default({}),
    startedAt: ts().notNull().defaultNow(),
    finishedAt: ts(),
    messagesRead: integer().notNull().default(0),
    messagesStored: integer().notNull().default(0),
    ratesObserved: integer().notNull().default(0),
    errors: jsonb().$type<ImportError[]>().notNull().default([]),
    startedBy: uuid().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('imports_tenant_idx').on(t.tenantId, t.startedAt),
    enumCheck('imports_source_check', t.source, IMPORT_SOURCES),
    enumCheck('imports_status_check', t.status, IMPORT_STATUSES),
  ],
);

export interface ObservationEvidence {
  /** Per field: the exact supporting text and the model's confidence (06 §8.1). */
  fields: Record<string, { quote: string | null; confidence: number }>;
  /** The prompt and call that read it. */
  aiCallId?: string | null;
  promptVersion?: number | null;
  /** The name of the party as written (a partner or customer not yet in Organizations). */
  partyName?: string | null;
}

export const rateObservations = pgTable(
  'rate_observations',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().$type<ObservationKind>().notNull(),
    mode: text().$type<Mode>().notNull(),
    originCode: text(),
    originText: text().notNull(),
    destinationCode: text(),
    destinationText: text().notNull(),
    viaCode: text(),
    unit: text().$type<RateUnit>().notNull(),
    priceMinor: money().notNull(),
    currency: text().notNull(),
    surcharges: jsonb().$type<RateSurcharge[]>().notNull().default([]),
    minChargeMinor: money(),
    transitDays: integer(),
    validFrom: date({ mode: 'string' }),
    validTo: date({ mode: 'string' }),
    /** 20GP, 40GP, 40HC, 45HC for FCL. */
    equipment: text(),
    /** The customer (sold) or the partner or carrier (bought), when code knows them. */
    organizationId: uuid().references(() => organizations.id),
    carrierId: uuid().references(() => organizations.id),
    observedAt: ts().notNull(),
    sourceMessageId: uuid()
      .notNull()
      .references(() => messages.id),
    sourceFileId: uuid().references(() => files.id),
    sourceKind: text().$type<ObservationSourceKind>().notNull(),
    evidence: jsonb().$type<ObservationEvidence>().notNull().default({ fields: {} }),
    confidence: real().notNull(),
    status: text().$type<ObservationStatus>().notNull().default('observed'),
    confirmedBy: uuid().references(() => users.id),
    confirmedAt: ts(),
    confirmedRateId: uuid().references(() => rates.id),
    dedupeKey: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('rate_observations_dedupe_uq').on(t.tenantId, t.dedupeKey),
    index('rate_observations_lane_idx').on(t.tenantId, t.mode, t.originCode, t.destinationCode),
    index('rate_observations_observed_idx').on(t.tenantId, t.observedAt),
    index('rate_observations_message_idx').on(t.tenantId, t.sourceMessageId),
    index('rate_observations_search_trgm').using(
      'gin',
      sql`(${t.originText} || ' ' || ${t.destinationText}) gin_trgm_ops`,
    ),
    enumCheck('rate_observations_kind_check', t.kind, OBSERVATION_KINDS),
    enumCheck('rate_observations_mode_check', t.mode, MODES),
    enumCheck('rate_observations_unit_check', t.unit, RATE_UNITS),
    enumCheck('rate_observations_source_kind_check', t.sourceKind, OBSERVATION_SOURCE_KINDS),
    enumCheck('rate_observations_status_check', t.status, OBSERVATION_STATUSES),
  ],
);
