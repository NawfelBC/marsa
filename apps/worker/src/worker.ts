import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Server } from 'node:http';
import { systemClock, type Clock } from '@marsa/core/clock';
import { asSystem, connect, heartbeatsTableExists, recordHeartbeat, type Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { PgBoss } from 'pg-boss';
import { isHealthy, startHealthServer, type HealthState } from './health';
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
  healthy(): boolean;
  boss: PgBoss;
  db: Db;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createWorker(options: WorkerOptions): Worker {
  const clock = options.clock ?? systemClock;
  const instanceId = `${hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const startedAt = clock.now();
  const db = connect(options.databaseUrl, { max: 5, applicationName: 'marsa-worker' });
  const system = () => asSystem(db);
  const boss = new PgBoss({ connectionString: options.databaseUrl, application_name: 'marsa-worker-queue' });
  const log = options.log;
  const state: HealthState = { instanceId, version: options.version, queueStarted: false, lastBeatAt: null };
  let interval: NodeJS.Timeout | undefined;
  let health: Server | undefined;

  boss.on('error', (err: unknown) => log.error({ event: 'queue.error', err }));
  const beatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const healthy = () => isHealthy(state, clock.now(), beatIntervalMs * 2 + 5_000);

  const beat = async () => {
    const at = clock.now();
    try {
      await recordHeartbeat(system(), { instanceId, startedAt, version: options.version, at });
      state.lastBeatAt = at;
    } catch (err) {
      log.warn({ event: 'worker.heartbeat.failed', err });
    }
  };

  return {
    instanceId,
    healthy,
    boss,
    db,
    async start() {
      if (!(await heartbeatsTableExists(system()))) {
        throw new Error('The database schema is missing: run `pnpm db:migrate` before starting the worker.');
      }
      await boss.start();
      await boss.createQueue(HEARTBEAT_JOB, { retryLimit: 0, expireInSeconds: 60 });
      await boss.schedule(HEARTBEAT_JOB, '* * * * *', {}, { tz: 'UTC' });
      await boss.work(
        HEARTBEAT_JOB,
        { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2 },
        wrapHandler(
          HEARTBEAT_JOB,
          { log, system },
          { retryLimit: 0, recordSuccess: false },
          heartbeatJob({ system, clock, instanceId, startedAt, version: options.version }),
        ),
      );
      state.queueStarted = true;
      await beat();
      interval = setInterval(() => void beat(), beatIntervalMs);
      if (options.healthPort > 0) health = await startHealthServer(options.healthPort, () => state, healthy);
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
