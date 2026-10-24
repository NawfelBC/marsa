import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Server } from 'node:http';
import { systemClock, type Clock } from '@marsa/core/clock';
import { createDb, recordHeartbeat, type DbHandle } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { PgBoss } from 'pg-boss';
import { startHealthServer, type HealthState } from './health';
import { wrapHandler } from './job-runner';
import { HEARTBEAT_JOB, heartbeatJob } from './jobs/heartbeat';

export interface WorkerOptions {
  databaseUrl: string;
  log: Logger;
  version: string;
  /** 0 disables the HTTP health server (tests). */
  healthPort: number;
  clock?: Clock;
  /** Interval of the direct heartbeat row update (default 30 s). */
  heartbeatIntervalMs?: number;
  /** Queue polling interval in seconds (default 2). */
  pollingIntervalSeconds?: number;
}

export interface Worker {
  instanceId: string;
  boss: PgBoss;
  db: DbHandle;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createWorker(options: WorkerOptions): Worker {
  const clock = options.clock ?? systemClock;
  const instanceId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const startedAt = clock.now();
  const db = createDb(options.databaseUrl, { max: 5, applicationName: 'marsa-worker' });
  const boss = new PgBoss({ connectionString: options.databaseUrl, application_name: 'marsa-worker-queue' });
  const log = options.log;
  const state: HealthState = { instanceId, version: options.version, queueStarted: false, lastBeatAt: null };
  let interval: NodeJS.Timeout | undefined;
  let health: Server | undefined;

  boss.on('error', (err: unknown) => log.error({ event: 'queue.error', err }));

  const beat = async () => {
    const at = clock.now();
    try {
      await recordHeartbeat(db.db, { instanceId, startedAt, version: options.version, at });
      state.lastBeatAt = at;
    } catch (err) {
      log.warn({ event: 'worker.heartbeat.failed', err });
    }
  };

  return {
    instanceId,
    boss,
    db,
    async start() {
      await boss.start();
      await boss.createQueue(HEARTBEAT_JOB, { retryLimit: 0, expireInSeconds: 60 });
      await boss.schedule(HEARTBEAT_JOB, '* * * * *', {}, { tz: 'UTC' });
      await boss.work(
        HEARTBEAT_JOB,
        { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2 },
        wrapHandler(
          HEARTBEAT_JOB,
          log,
          heartbeatJob({ db: db.db, clock, instanceId, startedAt, version: options.version }),
        ),
      );
      state.queueStarted = true;
      await beat();
      interval = setInterval(() => void beat(), options.heartbeatIntervalMs ?? 30_000);
      if (options.healthPort > 0) health = await startHealthServer(options.healthPort, () => state);
      log.info({ event: 'worker.started', instanceId, version: options.version }, 'Marsa worker started');
    },
    async stop() {
      if (interval) clearInterval(interval);
      await new Promise<void>((resolve) => (health ? health.close(() => resolve()) : resolve()));
      await boss.stop({ graceful: true, timeout: 10_000 });
      await db.close();
      log.info({ event: 'worker.stopped', instanceId });
    },
  };
}
