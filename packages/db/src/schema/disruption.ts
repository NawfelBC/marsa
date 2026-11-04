import {
  ADVISORY_SOURCES,
  ADVISORY_STATUSES,
  type AdvisorySource,
  type AdvisoryStatus,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import { date, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, ts, updatedAt } from './columns';
import { files, messages } from './communication';
import { organizations } from './parties';
import { tenants } from './tenancy';

// Disruption Watch (M16): a carrier's advisory as read (its items with their source lines). Who it affects
// is worked out by code when the page is read and when notices are drafted, from the quotes, shipments and
// offers of that moment (core `matchAdvisory`), so nothing here goes stale.

export const advisories = pgTable(
  'advisories',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    source: text().$type<AdvisorySource>().notNull(),
    status: text().$type<AdvisoryStatus>().notNull().default('reading'),
    messageId: uuid().references(() => messages.id),
    fileId: uuid().references(() => files.id),
    /** Text pasted by a person, when that is how it came. */
    pastedText: text(),
    /** One per form submit (a double-click adds one advisory). */
    requestKey: text(),
    carrierName: text(),
    carrierOrgId: uuid().references(() => organizations.id),
    title: text(),
    advisoryDate: date({ mode: 'string' }),
    effectiveDate: date({ mode: 'string' }),
    /** `AdvisoryItem[]` with each item's source line (core). */
    items: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    /** The approvals drafted for it: notices to customers and revised quotes. */
    draftedAt: ts(),
    error: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('advisories_tenant_idx').on(t.tenantId, t.createdAt),
    // One advisory per email (a retried job or a re-delivered webhook) and per form submit.
    uniqueIndex('advisories_message_uq')
      .on(t.tenantId, t.messageId)
      .where(sql`${t.messageId} is not null`),
    uniqueIndex('advisories_request_key_uq')
      .on(t.tenantId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    enumCheck('advisories_source_check', t.source, ADVISORY_SOURCES),
    enumCheck('advisories_status_check', t.status, ADVISORY_STATUSES),
  ],
);
