import type { CrewRoleKey } from '@marsa/core/crew';
import { CREW_EVENT_TYPES, type CrewEventType, type StepRef } from '@marsa/core/live';
import { bigserial, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts } from './columns';
import { tenants } from './tenancy';

export const CREW_TASK_STATUSES = ['running', 'done', 'waiting_approval', 'failed'] as const;
export type CrewTaskStatus = (typeof CREW_TASK_STATUSES)[number];

/**
 * One unit of crew work a person cares about (FEATURES-WOW §0.2): "Q-1194 · Air DXB → FRA". Its steps
 * are the trace the Live page reveals and the replay plays back.
 */
export const crewTasks = pgTable(
  'crew_tasks',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    roleKey: text().$type<CrewRoleKey>().notNull(),
    /** What kind of work ("quote.draft", "document.check"): decides the planned step count. */
    kind: text().notNull(),
    title: text().notNull(),
    subjectType: text(),
    subjectId: text(),
    href: text(),
    status: text().$type<CrewTaskStatus>().notNull().default('running'),
    planned: integer().notNull().default(1),
    summary: text(),
    approvalId: uuid(),
    traceId: text(),
    startedAt: ts().notNull().defaultNow(),
    finishedAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index('crew_tasks_role_idx').on(t.tenantId, t.roleKey, t.startedAt),
    index('crew_tasks_subject_idx').on(t.tenantId, t.subjectType, t.subjectId),
    index('crew_tasks_approval_idx').on(t.tenantId, t.approvalId),
    index('crew_tasks_finished_idx').on(t.tenantId, t.finishedAt),
    enumCheck('crew_tasks_status_check', t.status, CREW_TASK_STATUSES),
  ],
);

/** The ordered steps of a task with their evidence references (source quote, rate row, rule, value). */
export const taskSteps = pgTable(
  'task_steps',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    taskId: uuid()
      .notNull()
      .references(() => crewTasks.id),
    seq: integer().notNull(),
    label: text().notNull(),
    /** read · extract · rule · compute · check · draft · link · send: the replay groups steps by it. */
    stage: text().notNull(),
    refs: jsonb().$type<StepRef[]>().notNull().default([]),
    at: ts().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('task_steps_seq_uq').on(t.taskId, t.seq),
    index('task_steps_tenant_idx').on(t.tenantId),
  ],
);

/**
 * The live stream (FEATURES-WOW §0.1). The bigserial id is the SSE event id, so a reconnect with
 * Last-Event-ID resumes exactly. A trigger NOTIFYs `crew_events` on insert so every web instance fans
 * out; rows older than two days are purged (the stream is for now, the trace lives in task_steps).
 */
export const crewEvents = pgTable(
  'crew_events',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    type: text().$type<CrewEventType>().notNull(),
    roleKey: text().$type<CrewRoleKey>(),
    taskId: uuid(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('crew_events_tenant_idx').on(t.tenantId, t.id),
    index('crew_events_created_idx').on(t.createdAt),
    enumCheck('crew_events_type_check', t.type, CREW_EVENT_TYPES),
  ],
);
