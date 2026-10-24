import { sql } from 'drizzle-orm';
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
