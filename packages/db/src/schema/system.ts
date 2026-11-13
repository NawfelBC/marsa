import { bigint, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

// Not tenant-owned: one row per running worker process (07-observability §6).
export const workerHeartbeats = pgTable('worker_heartbeats', {
  instanceId: text('instance_id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  lastBeatAt: timestamp('last_beat_at', { withTimezone: true }).notNull(),
  lastJobAt: timestamp('last_job_at', { withTimezone: true }),
  version: text('version').notNull(),
});

// Not tenant-owned: the shared forwarding mailbox (B102). One row per IMAP account and folder: the
// UIDVALIDITY and the last UID handled, so a restart resumes and a UIDVALIDITY change starts over.
export const forwardingMailboxState = pgTable('forwarding_mailbox_state', {
  account: text('account').primaryKey(),
  uidValidity: text('uid_validity'),
  lastUid: bigint('last_uid', { mode: 'number' }).notNull().default(0),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastError: text('last_error'),
  /** A message that failed to process, and how many runs in a row it failed (quarantined at 3). */
  failedUid: bigint('failed_uid', { mode: 'number' }),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Not tenant-owned: forwarded emails that went to the Rejected folder and why, for the operator console.
// Nothing about a rejected email is stored in any tenant (B102).
export const forwardingRejections = pgTable(
  'forwarding_rejections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    account: text('account').notNull(),
    uid: bigint('uid', { mode: 'number' }).notNull(),
    uidValidity: text('uid_validity').notNull(),
    reason: text('reason').notNull(),
    detail: text('detail'),
    fromAddress: text('from_address'),
    subject: text('subject'),
    alias: text('alias'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('forwarding_rejections_uid_uq').on(t.account, t.uidValidity, t.uid),
    index('forwarding_rejections_created_idx').on(t.createdAt),
  ],
);

// Not tenant-owned: the live demo inbox of a demo alias (B280), keyed by the alias so it survives "Reset
// demo" (which re-creates the demo company's connections). Open until a time, extra senders the operator
// always allows on it, the guest cap and when guests were last accepted (the rolling hour).
export const demoInboxes = pgTable('demo_inboxes', {
  alias: text('alias').primaryKey(),
  openUntil: timestamp('open_until', { withTimezone: true }),
  openedAt: timestamp('opened_at', { withTimezone: true }),
  extraAddresses: text('extra_addresses').array().notNull().default([]),
  extraDomains: text('extra_domains').array().notNull().default([]),
  hourlyCap: integer('hourly_cap').notNull().default(30),
  guestArrivals: timestamp('guest_arrivals', { withTimezone: true }).array().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
