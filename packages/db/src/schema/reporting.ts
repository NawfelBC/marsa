import {
  BRIEF_STATUSES,
  REPORT_PERIOD_KINDS,
  type BriefStatus,
  type ReportPeriodKind,
} from '@marsa/core/enums';
import { date, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts } from './columns';
import { approvals, outboundMessages } from './approvals';
import { aiCalls } from './observability';
import { tenants, users } from './tenancy';

export const briefs = pgTable(
  'briefs',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    forDate: date({ mode: 'string' }).notNull(),
    periodStart: ts().notNull(),
    periodEnd: ts().notNull(),
    recipientUserId: uuid()
      .notNull()
      .references(() => users.id),
    content: jsonb().$type<Record<string, unknown>>().notNull(),
    textRendered: text().notNull(),
    status: text().$type<BriefStatus>().notNull().default('composed'),
    outboundMessageId: uuid().references(() => outboundMessages.id),
    messageId: uuid(),
    aiCallId: uuid().references(() => aiCalls.id),
    sentAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    // A brief is sent once per recipient per day (02 §4.5).
    uniqueIndex('briefs_once_uq').on(t.tenantId, t.forDate, t.recipientUserId),
    enumCheck('briefs_status_check', t.status, BRIEF_STATUSES),
  ],
);

export const reports = pgTable(
  'reports',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    periodKind: text().$type<ReportPeriodKind>().notNull(),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    metrics: jsonb().$type<Record<string, unknown>>().notNull(),
    narrative: jsonb().$type<Record<string, unknown>>(),
    aiCallId: uuid().references(() => aiCalls.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('reports_period_uq').on(t.tenantId, t.periodKind, t.periodStart),
    enumCheck('reports_period_check', t.periodKind, REPORT_PERIOD_KINDS),
  ],
);

export const metricSnapshots = pgTable(
  'metric_snapshots',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    date: date({ mode: 'string' }).notNull(),
    metrics: jsonb().$type<Record<string, number>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('metric_snapshots_uq').on(t.tenantId, t.date),
    index('metric_snapshots_idx').on(t.tenantId, t.date),
  ],
);

/**
 * A "Reply YES to send …" waiting for its YES (D6): one per user, kept apart from the briefs so a YES works
 * whether or not a brief exists for the day, and taken once.
 */
export const whatsappConfirmations = pgTable(
  'whatsapp_confirmations',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    approvalId: uuid()
      .notNull()
      .references(() => approvals.id),
    question: text().notNull(),
    expiresAt: ts().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('whatsapp_confirmations_user_uq').on(t.tenantId, t.userId)],
);
