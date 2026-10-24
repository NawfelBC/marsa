import { pruneHeartbeats, recordHeartbeat, type Database } from '@marsa/db';
import type { Clock } from '@marsa/core/clock';

export const HEARTBEAT_JOB = 'worker.heartbeat';

/** Proves the queue is flowing end to end: a cron job that records when this worker last ran a job. */
export function heartbeatJob(deps: {
  db: Database;
  clock: Clock;
  instanceId: string;
  startedAt: Date;
  version: string;
}) {
  return async () => {
    await recordHeartbeat(deps.db, {
      instanceId: deps.instanceId,
      startedAt: deps.startedAt,
      version: deps.version,
      at: deps.clock.now(),
      jobRan: true,
    });
    // Every restart (and every hot reload in dev) creates a new instance row; keep a day of history.
    await pruneHeartbeats(deps.db, new Date(deps.clock.now().getTime() - 24 * 60 * 60 * 1000));
  };
}
