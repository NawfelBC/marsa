import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Not tenant-owned: one row per running worker process (07-observability §6).
export const workerHeartbeats = pgTable('worker_heartbeats', {
  instanceId: text('instance_id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  lastBeatAt: timestamp('last_beat_at', { withTimezone: true }).notNull(),
  lastJobAt: timestamp('last_job_at', { withTimezone: true }),
  version: text('version').notNull(),
});
