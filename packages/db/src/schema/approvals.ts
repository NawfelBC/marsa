import {
  APPROVAL_KINDS,
  APPROVAL_PRIORITIES,
  APPROVAL_STATUSES,
  CHANNELS,
  CLIENT_ROLES,
  DEPARTMENTS,
  MEMORY_KINDS,
  OUTBOUND_STATUSES,
  type ApprovalKind,
  type ApprovalPriority,
  type ApprovalStatus,
  type Channel,
  type ClientRole,
  type Department,
  type MemoryKind,
  type OutboundStatus,
} from '@marsa/core/enums';
import { CREW_ROLE_KEYS, type CrewRoleKey } from '@marsa/core/crew';
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, money, ts, updatedAt } from './columns';
import { messages } from './communication';
import { organizations } from './parties';
import { shipments } from './shipments';
import { tenants, users } from './tenancy';

/** The queue at the heart of the product: everything the crew prepared that needs a person. */
export const approvals = pgTable(
  'approvals',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    crewRoleKey: text().$type<CrewRoleKey>().notNull(),
    kind: text().$type<ApprovalKind>().notNull(),
    title: text().notNull(),
    summary: text(),
    priority: text().$type<ApprovalPriority>().notNull().default('normal'),
    status: text().$type<ApprovalStatus>().notNull().default('pending'),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    originalPayload: jsonb().$type<Record<string, unknown>>().notNull(),
    evidence: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    subjectType: text(),
    subjectId: uuid(),
    shipmentId: uuid().references((): AnyPgColumn => shipments.id),
    organizationId: uuid().references(() => organizations.id),
    amountMinor: money(),
    currency: text(),
    requiredRole: text().$type<ClientRole>().notNull().default('staff'),
    assignedDepartment: text().$type<Department>(),
    assignedUserId: uuid().references(() => users.id),
    confidence: real(),
    idempotencyKey: text().notNull(),
    expiresAt: ts(),
    decidedBy: uuid().references(() => users.id),
    decidedAt: ts(),
    decisionNote: text(),
    /** Operator who decided on behalf of `decidedBy` while impersonating (audit keeps both identities). */
    decidedByOperatorId: uuid().references(() => users.id),
    edited: boolean().notNull().default(false),
    executedAt: ts(),
    executionResult: jsonb().$type<Record<string, unknown>>(),
    executionError: text(),
    attempts: integer().notNull().default(0),
    traceId: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // One live approval per natural key (07 §8.7).
    uniqueIndex('approvals_idempotency_live_uq')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`${t.status} in ('pending', 'approved', 'executing')`),
    index('approvals_queue_idx').on(t.tenantId, t.status, t.priority, t.createdAt),
    index('approvals_shipment_idx').on(t.tenantId, t.shipmentId),
    index('approvals_decided_idx').on(t.tenantId, t.decidedAt),
    enumCheck('approvals_role_key_check', t.crewRoleKey, CREW_ROLE_KEYS),
    enumCheck('approvals_kind_check', t.kind, APPROVAL_KINDS),
    enumCheck('approvals_priority_check', t.priority, APPROVAL_PRIORITIES),
    enumCheck('approvals_status_check', t.status, APPROVAL_STATUSES),
    enumCheck('approvals_required_role_check', t.requiredRole, CLIENT_ROLES),
    enumCheck('approvals_department_check', t.assignedDepartment, DEPARTMENTS),
  ],
);

/** What actually left, after execution. */
export const outboundMessages = pgTable(
  'outbound_messages',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    approvalId: uuid()
      .notNull()
      .references(() => approvals.id),
    messageId: uuid().references(() => messages.id),
    /** Position of the message in the approval's payload: with the approval id, the idempotency key. */
    seq: integer().notNull().default(0),
    channel: text().$type<Channel>().notNull(),
    adapter: text().notNull(),
    externalId: text(),
    status: text().$type<OutboundStatus>().notNull(),
    error: text(),
    sentAt: ts(),
    createdAt: createdAt(),
  },
  (t) => [
    index('outbound_messages_approval_idx').on(t.tenantId, t.approvalId),
    // A message of an approval is sent at most once, whatever retries happen (02 §2.5.3).
    uniqueIndex('outbound_messages_sent_uq')
      .on(t.approvalId, t.seq)
      .where(sql`${t.status} = 'sent'`),
    enumCheck('outbound_messages_channel_check', t.channel, CHANNELS),
    enumCheck('outbound_messages_status_check', t.status, OUTBOUND_STATUSES),
  ],
);

/** Corrections become examples (active at once) and rules (active after confirmation, D20). */
export const memoryItems = pgTable(
  'memory_items',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    crewRoleKey: text().$type<CrewRoleKey>().notNull(),
    promptKey: text().notNull(),
    kind: text().$type<MemoryKind>().notNull(),
    title: text().notNull(),
    context: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    before: jsonb(),
    after: jsonb(),
    instruction: text(),
    scope: jsonb()
      .$type<{ organizationId?: string; lane?: string; docType?: string }>()
      .notNull()
      .default({}),
    /** Structured action for rules applied by code (option order, quote currency), never prices. */
    action: jsonb().$type<Record<string, unknown>>(),
    evidence: text(),
    sourceApprovalId: uuid().references(() => approvals.id),
    createdBy: uuid().references(() => users.id),
    active: boolean().notNull().default(true),
    confirmedBy: uuid().references(() => users.id),
    confirmedAt: ts(),
    dismissedAt: ts(),
    useCount: integer().notNull().default(0),
    lastUsedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('memory_items_lookup_idx').on(t.tenantId, t.promptKey, t.kind, t.active),
    enumCheck('memory_items_role_key_check', t.crewRoleKey, CREW_ROLE_KEYS),
    enumCheck('memory_items_kind_check', t.kind, MEMORY_KINDS),
  ],
);
