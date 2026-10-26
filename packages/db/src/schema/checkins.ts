import { sql } from 'drizzle-orm';
import { index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { approvals } from './approvals';
import { createdAt, enumCheck, id, ts, updatedAt } from './columns';
import { organizations } from './parties';
import { tenants } from './tenancy';

// Customers gone quiet (02 §3.8, D8): the weekly scan's suggestions, with the check-in already drafted.
// A suggestion is not an approval; a salesperson's "Review check-in" turns it into one (09 §1.4).

export const CHECKIN_STATUSES = ['suggested', 'reviewed', 'dismissed'] as const;

export const checkinSuggestions = pgTable(
  'checkin_suggestions',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    /** Shipments a month in the six months before the last one. */
    perMonth: numeric({ precision: 6, scale: 2, mode: 'number' }).notNull(),
    /** "6 containers / month". */
    usually: text().notNull(),
    usualLane: text(),
    lastShipmentAt: ts().notNull(),
    daysSinceLast: integer().notNull(),
    lostVolume: text().$type<'high' | 'medium' | 'low'>().notNull(),
    /** The drafted check-in (followup.draft, kind dormant_checkin). */
    draft: jsonb()
      .$type<{ subject: string | null; body: string; language: 'en' | 'ar'; to: string | null }>()
      .notNull(),
    status: text().$type<(typeof CHECKIN_STATUSES)[number]>().notNull().default('suggested'),
    /** Dismissed as "seasonal": no new suggestion before this instant. */
    snoozedUntil: ts(),
    approvalId: uuid().references(() => approvals.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('checkin_suggestions_org_idx').on(t.tenantId, t.organizationId, t.createdAt),
    uniqueIndex('checkin_suggestions_open_uq')
      .on(t.tenantId, t.organizationId)
      .where(sql`${t.status} = 'suggested'`),
    enumCheck('checkin_suggestions_status_check', t.status, CHECKIN_STATUSES),
  ],
);
