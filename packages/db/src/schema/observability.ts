import {
  AI_ERROR_KINDS,
  AI_TIERS,
  AUDIT_ACTOR_TYPES,
  ERROR_GROUP_STATUSES,
  JOB_EVENT_STATUSES,
  SERVICES,
  type AiErrorKind,
  type AiTier,
  type AuditActorType,
  type ErrorGroupStatus,
  type JobEventStatus,
  type Service,
} from '@marsa/core/enums';
import type { CrewRoleKey } from '@marsa/core/crew';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts } from './columns';
import { tenants, users } from './tenancy';

/**
 * Business history in plain English, append-only: a trigger refuses UPDATE and DELETE
 * (04-architecture §11). Tasks are rows with actor_type = 'crew' and a TASK_ACTIONS action.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    actorType: text().$type<AuditActorType>().notNull(),
    actorUserId: uuid().references(() => users.id),
    actorRoleKey: text().$type<CrewRoleKey>(),
    action: text().notNull(),
    subjectType: text(),
    subjectId: text(),
    summary: text().notNull(),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** Shown in "Live crew activity": one entry per unit of work a person cares about (B32). */
    feed: boolean().notNull().default(false),
    aiCallId: uuid().references((): AnyPgColumn => aiCalls.id),
    traceId: text().notNull(),
    ip: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('audit_log_tenant_action_idx').on(t.tenantId, t.actorType, t.action, t.createdAt),
    index('audit_log_subject_idx').on(t.tenantId, t.subjectType, t.subjectId),
    index('audit_log_trace_idx').on(t.traceId),
    index('audit_log_feed_idx')
      .on(t.tenantId, t.createdAt)
      .where(sql`${t.feed}`),
    enumCheck('audit_log_actor_check', t.actorType, AUDIT_ACTOR_TYPES),
  ],
);

/** Every model call, including failures and repair attempts; visible to operators only. */
export const aiCalls = pgTable(
  'ai_calls',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    crewRoleKey: text().$type<CrewRoleKey>(),
    promptKey: text().notNull(),
    promptVersion: integer().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    tier: text().$type<AiTier>().notNull(),
    input: jsonb(),
    outputRaw: text(),
    outputParsed: jsonb(),
    schemaValid: boolean().notNull().default(false),
    repairAttempted: boolean().notNull().default(false),
    errorKind: text().$type<AiErrorKind>(),
    errorMessage: text(),
    tokensIn: integer(),
    tokensOut: integer(),
    costUsd: numeric({ precision: 10, scale: 6, mode: 'number' }),
    latencyMs: integer(),
    confidence: real(),
    traceId: text().notNull(),
    jobId: text(),
    subjectType: text(),
    subjectId: text(),
    attempt: integer().notNull().default(1),
    replayOfId: uuid().references((): AnyPgColumn => aiCalls.id),
    pinned: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('ai_calls_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('ai_calls_trace_idx').on(t.traceId),
    index('ai_calls_prompt_idx').on(t.promptKey, t.createdAt),
    index('ai_calls_subject_idx').on(t.subjectType, t.subjectId),
    enumCheck('ai_calls_tier_check', t.tier, AI_TIERS),
    enumCheck('ai_calls_error_check', t.errorKind, AI_ERROR_KINDS),
  ],
);

export const jobEvents = pgTable(
  'job_events',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    jobName: text().notNull(),
    jobId: text().notNull(),
    parentJobId: text(),
    status: text().$type<JobEventStatus>().notNull(),
    attempt: integer().notNull().default(1),
    durationMs: integer(),
    error: text(),
    note: text(),
    traceId: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('job_events_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('job_events_trace_idx').on(t.traceId),
    index('job_events_job_idx').on(t.jobName, t.status, t.createdAt),
    enumCheck('job_events_status_check', t.status, JOB_EVENT_STATUSES),
  ],
);

/** Mutating requests and errors only (07 §4.2). */
export const requestLog = pgTable(
  'request_log',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    traceId: text().notNull(),
    method: text().notNull(),
    path: text().notNull(),
    userId: uuid().references(() => users.id),
    status: integer().notNull(),
    durationMs: integer(),
    createdAt: createdAt(),
  },
  (t) => [index('request_log_trace_idx').on(t.traceId), index('request_log_created_idx').on(t.createdAt)],
);

export const errorEvents = pgTable(
  'error_events',
  {
    id: id(),
    fingerprint: text().notNull(),
    tenantId: uuid().references(() => tenants.id),
    traceId: text(),
    service: text().$type<Service>().notNull(),
    kind: text().notNull(),
    message: text().notNull(),
    stack: text(),
    context: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('error_events_fingerprint_idx').on(t.fingerprint, t.createdAt),
    index('error_events_created_idx').on(t.createdAt),
    enumCheck('error_events_service_check', t.service, SERVICES),
  ],
);

/**
 * Operator alerts (07 §5): one row per alert key and tenant ("ai.error_rate" for one tenant), active
 * while its condition holds. Re-notified at most every 30 minutes, with a "resolved" message when it
 * clears.
 */
export const opsAlerts = pgTable(
  'ops_alerts',
  {
    id: id(),
    /** alertKey + subject, e.g. "ai.budget:<tenant id>" or "queue.backlog:system". */
    key: text().notNull().unique(),
    alertKey: text().notNull(),
    tenantId: uuid().references(() => tenants.id),
    severity: text().$type<'warning' | 'critical'>().notNull(),
    active: boolean().notNull().default(true),
    message: text().notNull(),
    value: text(),
    threshold: text(),
    link: text(),
    firstFiredAt: ts().notNull().defaultNow(),
    lastNotifiedAt: ts(),
    resolvedAt: ts(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [
    index('ops_alerts_active_idx').on(t.active, t.updatedAt),
    enumCheck('ops_alerts_severity_check', t.severity, ['warning', 'critical'] as const),
  ],
);

/** Operator triage state for an error fingerprint (07 §4.5). */
export const errorGroups = pgTable(
  'error_groups',
  {
    fingerprint: text().primaryKey(),
    status: text().$type<ErrorGroupStatus>().notNull().default('open'),
    note: text(),
    updatedAt: ts().notNull().defaultNow(),
  },
  (t) => [enumCheck('error_groups_status_check', t.status, ERROR_GROUP_STATUSES)],
);

export const evalCases = pgTable(
  'eval_cases',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    suite: text().notNull(),
    promptKey: text().notNull(),
    inputRef: jsonb().$type<Record<string, unknown>>().notNull(),
    expected: jsonb().$type<Record<string, unknown>>().notNull(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdFromAiCallId: uuid().references(() => aiCalls.id),
    createdAt: createdAt(),
  },
  (t) => [index('eval_cases_suite_idx').on(t.suite)],
);

export const evalRuns = pgTable(
  'eval_runs',
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id),
    suite: text().notNull(),
    provider: text().notNull(),
    modelMap: jsonb().$type<Record<string, string>>().notNull().default({}),
    promptVersions: jsonb().$type<Record<string, number>>().notNull().default({}),
    startedAt: ts().notNull().defaultNow(),
    finishedAt: ts(),
    summary: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index('eval_runs_suite_idx').on(t.suite, t.startedAt)],
);

export const evalResults = pgTable(
  'eval_results',
  {
    id: id(),
    runId: uuid()
      .notNull()
      .references(() => evalRuns.id, { onDelete: 'cascade' }),
    caseId: text().notNull(),
    passed: boolean().notNull(),
    score: numeric({ precision: 6, scale: 4, mode: 'number' }),
    fieldResults: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    aiCallId: uuid().references(() => aiCalls.id),
    createdAt: createdAt(),
  },
  (t) => [index('eval_results_run_idx').on(t.runId)],
);
