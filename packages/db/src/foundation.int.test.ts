import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL } from '../test/db';
import { createDb } from './client';
import { latestHeartbeat, recordHeartbeat } from './heartbeats';
import { runMigrations } from './migrate';

const handle = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => handle.close());

describe('database foundation', () => {
  it('has pgvector (>= 0.8) and pg_trgm installed', async () => {
    const result = await handle.db.execute<{ extname: string; extversion: string }>(
      sql`select extname, extversion from pg_extension where extname in ('vector', 'pg_trgm') order by extname`,
    );
    const byName = Object.fromEntries(result.rows.map((r) => [r.extname, r.extversion]));
    expect(Object.keys(byName)).toEqual(['pg_trgm', 'vector']);
    const [major = 0, minor = 0] = String(byName.vector).split('.').map(Number);
    expect(major > 0 || minor >= 8).toBe(true);
  });

  it('runs migrations idempotently', async () => {
    await expect(runMigrations(TEST_DATABASE_URL)).resolves.toBeUndefined();
  });

  it('upserts worker heartbeats', async () => {
    const instanceId = `test-${Date.now()}`;
    const startedAt = new Date('2026-10-27T05:00:00Z');
    await recordHeartbeat(handle.db, { instanceId, startedAt, version: 'v1', at: startedAt });
    const later = new Date('2026-10-27T05:00:30Z');
    await recordHeartbeat(handle.db, { instanceId, startedAt, version: 'v1', at: later, jobRan: true });
    const rows = await handle.db.execute<{ last_beat_at: Date; last_job_at: Date | null; started_at: Date }>(
      sql`select started_at, last_beat_at, last_job_at from worker_heartbeats where instance_id = ${instanceId}`,
    );
    expect(rows.rows).toHaveLength(1);
    expect(new Date(rows.rows[0]!.started_at).toISOString()).toBe(startedAt.toISOString());
    expect(new Date(rows.rows[0]!.last_beat_at).toISOString()).toBe(later.toISOString());
    expect(new Date(rows.rows[0]!.last_job_at!).toISOString()).toBe(later.toISOString());
    expect((await latestHeartbeat(handle.db))!.getTime()).toBeGreaterThanOrEqual(later.getTime());
  });
});
