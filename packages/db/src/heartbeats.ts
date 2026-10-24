import { lt, sql } from 'drizzle-orm';
import type { Database } from './client';
import { workerHeartbeats } from './schema';

/** Upserts the heartbeat row of one worker instance. */
export async function recordHeartbeat(
  db: Database,
  beat: { instanceId: string; startedAt: Date; version: string; at: Date; jobRan?: boolean },
): Promise<void> {
  await db
    .insert(workerHeartbeats)
    .values({
      instanceId: beat.instanceId,
      startedAt: beat.startedAt,
      lastBeatAt: beat.at,
      lastJobAt: beat.jobRan ? beat.at : null,
      version: beat.version,
    })
    .onConflictDoUpdate({
      target: workerHeartbeats.instanceId,
      set: {
        lastBeatAt: beat.at,
        version: beat.version,
        ...(beat.jobRan ? { lastJobAt: beat.at } : {}),
      },
    });
}

/** Most recent heartbeat across all workers, or null if none ever ran. */
export async function latestHeartbeat(db: Database): Promise<Date | null> {
  const rows = await db
    .select({ at: sql<Date | null>`max(${workerHeartbeats.lastBeatAt})` })
    .from(workerHeartbeats);
  const at = rows[0]?.at;
  return at ? new Date(at) : null;
}

/** Deletes heartbeat rows of workers that stopped beating before `before` (restarts create new rows). */
export async function pruneHeartbeats(db: Database, before: Date): Promise<number> {
  const deleted = await db
    .delete(workerHeartbeats)
    .where(lt(workerHeartbeats.lastBeatAt, before))
    .returning();
  return deleted.length;
}

/** True when the schema the worker needs exists, i.e. `pnpm db:migrate` has run. */
export async function heartbeatsTableExists(db: Database): Promise<boolean> {
  const result = await db.execute<{ exists: boolean }>(
    sql`select to_regclass('public.worker_heartbeats') is not null as exists`,
  );
  return Boolean(result.rows[0]?.exists);
}
