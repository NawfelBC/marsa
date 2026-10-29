import type { FieldLocations } from '@marsa/core/xray';
import {
  CHECK_KINDS,
  CHECK_RESOLUTIONS,
  CHECK_RESULTS,
  CHECK_STATUSES,
  CHECK_SUBJECTS,
  DOC_TYPES,
  DOCUMENT_STATUSES,
  SEVERITIES,
  type CheckKind,
  type CheckResolution,
  type CheckResult,
  type CheckStatus,
  type CheckSubject,
  type DocType,
  type DocumentStatus,
  type Severity,
} from '@marsa/core/enums';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, enumCheck, id, ts } from './columns';
import { files, messages } from './communication';
import { shipments } from './shipments';
import { tenants, users } from './tenancy';
import { aiCalls } from './observability';
import { approvals } from './approvals';

/**
 * One logical document inside a file. Multi-document PDFs give several rows with page ranges
 * (page_start/page_end replace the int4range of 05-data-model; see DECISIONS B15).
 */
export const documents = pgTable(
  'documents',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    fileId: uuid()
      .notNull()
      .references(() => files.id),
    shipmentId: uuid().references((): AnyPgColumn => shipments.id),
    messageId: uuid().references(() => messages.id),
    docType: text().$type<DocType>().notNull(),
    docTypeConfidence: real(),
    isDraft: boolean().notNull().default(false),
    pageStart: integer(),
    pageEnd: integer(),
    status: text().$type<DocumentStatus>().notNull().default('received'),
    /** Where each evidence quote sits on its page (FEATURES-WOW §3 X-ray), keyed by the quote. */
    fieldLocations: jsonb().$type<FieldLocations>().notNull().default({}),
    extracted: jsonb().$type<Record<string, unknown>>(),
    extractionSchemaVersion: integer(),
    overallConfidence: real(),
    /** When extraction finished ("documents checked today", 02 §2.4). */
    extractedAt: ts(),
    /** Set when a later file with the same sha256 duplicates this document (02 §3.2 edge case 11). */
    duplicateOfId: uuid().references((): AnyPgColumn => documents.id),
    supersededById: uuid().references((): AnyPgColumn => documents.id),
    failureReason: text(),
    verifiedBy: uuid().references(() => users.id),
    verifiedAt: ts(),
    aiCallId: uuid().references((): AnyPgColumn => aiCalls.id),
    createdAt: createdAt(),
  },
  (t) => [
    // Idempotent extraction: one row per (file, page range).
    unique('documents_file_range_uq').on(t.tenantId, t.fileId, t.pageStart, t.pageEnd).nullsNotDistinct(),
    index('documents_shipment_idx').on(t.tenantId, t.shipmentId, t.docType),
    index('documents_status_idx').on(t.tenantId, t.status),
    enumCheck('documents_doc_type_check', t.docType, DOC_TYPES),
    enumCheck('documents_status_check', t.status, DOCUMENT_STATUSES),
  ],
);

/** Results of deterministic checks: pass/fail is decided by code only. */
export const checks = pgTable(
  'checks',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    kind: text().$type<CheckKind>().notNull(),
    subjectType: text().$type<CheckSubject>().notNull(),
    subjectId: uuid().notNull(),
    field: text(),
    result: text().$type<CheckResult>().notNull(),
    severity: text().$type<Severity>().notNull(),
    message: text().notNull(),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text().$type<CheckStatus>().notNull().default('open'),
    resolution: text().$type<CheckResolution>(),
    resolvedBy: uuid().references(() => users.id),
    resolvedAt: ts(),
    approvalId: uuid().references((): AnyPgColumn => approvals.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('checks_subject_idx').on(t.tenantId, t.subjectType, t.subjectId),
    index('checks_kind_idx').on(t.tenantId, t.kind, t.createdAt),
    index('checks_open_idx').on(t.tenantId, t.status),
    // A shipment's cross-check keeps one row per field through its life (B54).
    uniqueIndex('checks_crosscheck_field_uq')
      .on(t.tenantId, t.subjectId, t.field)
      .where(sql`${t.kind} = 'doc_crosscheck' and ${t.subjectType} = 'shipment'`),
    enumCheck('checks_kind_check', t.kind, CHECK_KINDS),
    enumCheck('checks_subject_check', t.subjectType, CHECK_SUBJECTS),
    enumCheck('checks_result_check', t.result, CHECK_RESULTS),
    enumCheck('checks_severity_check', t.severity, SEVERITIES),
    enumCheck('checks_status_check', t.status, CHECK_STATUSES),
    enumCheck('checks_resolution_check', t.resolution, CHECK_RESOLUTIONS),
  ],
);
