import { getContext } from '@marsa/observability';
import { PgBoss } from 'pg-boss';
import { JOBS, type JobDefinition, type JobName } from './registry';

// Sending jobs from web and worker (07 §1.2): every payload carries the current traceId, tenant and
// parent job, so a job's work shares the trace of what caused it. The web app's client neither runs
// jobs nor maintains the queue; only the worker does.

export interface JobContext {
  traceId: string;
  tenantId: string | null;
  parentJobId: string | null;
  /** A new trace started from another one (a re-run, a click on something an earlier trace made). */
  causedByTraceId?: string;
}

export interface SendOptions {
  /**
   * With `singletonSeconds`, at most one job per key is queued in each window (pg-boss throttling). On
   * our standard queues a key alone deduplicates nothing.
   */
  singletonKey?: string;
  singletonSeconds?: number;
  /** Higher runs first: work a person is waiting for (an approval being sent) passes housekeeping. */
  priority?: number;
  startAfterSeconds?: number;
  /** Starts a new trace instead of inheriting the current one. */
  newTrace?: { traceId: string; causedByTraceId: string };
}

export interface Queue {
  send(name: JobName, payload: Record<string, unknown>, options?: SendOptions): Promise<string | null>;
  retry(name: string, ids: string[]): Promise<number>;
  cancel(name: string, ids: string[]): Promise<number>;
  stop(): Promise<void>;
}

/** The context fields a job payload carries; throws outside a run context (a programming error). */
export function jobContext(options: SendOptions = {}): JobContext {
  const ctx = getContext();
  if (!ctx) throw new Error('Jobs are sent inside a request or job context');
  if (options.newTrace) {
    return {
      traceId: options.newTrace.traceId,
      ...(options.newTrace.causedByTraceId ? { causedByTraceId: options.newTrace.causedByTraceId } : {}),
      tenantId: ctx.tenantId ?? null,
      parentJobId: null,
    };
  }
  return { traceId: ctx.traceId, tenantId: ctx.tenantId ?? null, parentJobId: ctx.job?.id ?? null };
}

/** The retry and expiry policy of a queue, from the registry (used when creating and sending). */
export function queuePolicy(name: JobName) {
  const def: JobDefinition = JOBS[name];
  return {
    retryLimit: def.retryLimit,
    expireInSeconds: def.expireInSeconds,
    ...(def.retryDelay !== undefined ? { retryDelay: def.retryDelay } : {}),
    ...(def.retryBackoff !== undefined ? { retryBackoff: def.retryBackoff } : {}),
  };
}

/** The policy a queue is created with (fixed at creation in pg-boss). */
export function queueCreatePolicy(name: JobName) {
  const def: JobDefinition = JOBS[name];
  return { ...queuePolicy(name), ...(def.policy ? { policy: def.policy } : {}) };
}

/** pg-boss types its command results as `{}`; at runtime they report how many jobs changed. */
function affectedOf(result: unknown): number {
  const affected = (result as { affected?: unknown } | null)?.affected;
  return typeof affected === 'number' ? affected : 0;
}

export function createQueue(options: { connectionString: string; applicationName: string }): Queue {
  const boss = new PgBoss({
    connectionString: options.connectionString,
    application_name: options.applicationName,
    supervise: false,
    schedule: false,
    migrate: false,
    max: 2,
  });
  let started: Promise<unknown> | null = null;
  const ready = () => (started ??= boss.start());
  // Sending to a queue the worker has not created yet must not fail (the web app may start first).
  const created = new Map<string, Promise<unknown>>();
  const ensure = (name: JobName) => {
    if (!created.has(name)) {
      created.set(
        name,
        boss.createQueue(name, queueCreatePolicy(name)).catch(() => undefined),
      );
    }
    return created.get(name)!;
  };
  return {
    async send(name, payload, sendOptions = {}) {
      // Read the context before any await: starting the queue client may run outside it.
      const ctx = jobContext(sendOptions);
      await ready();
      await ensure(name);
      const { tenantId: _ignored, ...rest } = payload;
      // The tenant always comes from the context, never from the caller's payload.
      return boss.send(
        name,
        { ...rest, ...ctx },
        {
          ...queuePolicy(name),
          singletonKey: sendOptions.singletonKey,
          singletonSeconds: sendOptions.singletonSeconds,
          // pg-boss asserts an integer when the key is present: only set it when given.
          ...(sendOptions.priority !== undefined ? { priority: sendOptions.priority } : {}),
          startAfter: sendOptions.startAfterSeconds,
        },
      );
    },
    async retry(name, ids) {
      await ready();
      return affectedOf(await boss.retry(name, ids));
    },
    async cancel(name, ids) {
      await ready();
      return affectedOf(await boss.cancel(name, ids));
    },
    async stop() {
      if (started) await boss.stop({ graceful: false, timeout: 2000 });
    },
  };
}

/** Creates or upgrades the queue schema (the worker does this on start; tests and setup scripts too). */
export async function ensureQueueSchema(connectionString: string): Promise<void> {
  const boss = new PgBoss({ connectionString, supervise: false, schedule: false, max: 1 });
  await boss.start();
  await boss.stop({ graceful: false, timeout: 2000 });
}
