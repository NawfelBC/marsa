import { newTraceId } from '@marsa/core/trace';
import {
  recordErrorEvent,
  recordJobEvent,
  type CrewHold,
  type JobEventInput,
  type SystemDb,
} from '@marsa/db';
import {
  annotateContext,
  describeError,
  errorFingerprint,
  getContext,
  runWithContext,
  type Logger,
} from '@marsa/observability';
import type { Job } from 'pg-boss';

// Every job carries { tenantId?, traceId?, ... } (04-architecture §5). The wrapper restores the trace
// context so logs, audit rows and AI calls made by the handler share the job's traceId, and records each
// run in job_events (started, succeeded, retrying, failed) and each failure in error_events (07 §3).

export interface JobPayload {
  traceId?: string;
  tenantId?: string | null;
  parentJobId?: string | null;
}

export type JobHandler<T extends JobPayload> = (job: Job<T>) => Promise<void>;

export interface RunnerDeps {
  log: Logger;
  system: () => SystemDb;
  /**
   * "Pause crew" on a demo tenant (09 §3.4): a paused tenant's job is put back to run a little later
   * instead of running, and runs once the crew is resumed.
   */
  hold?: {
    /** Why this tenant's jobs wait (a paused demo crew, a company scheduled for deletion), or null. */
    paused: (tenantId: string) => Promise<CrewHold | null>;
    defer: (name: string, data: JobPayload, jobId: string, reason: CrewHold) => Promise<void>;
  };
  /** Whether the operator is debugging this tenant (07 §2.2): its jobs then write debug log lines. */
  debugging?: (tenantId: string) => Promise<boolean>;
  /** A tenant's job failed for good: its crew member needs attention (02 §2.13). */
  attention?: (input: { tenantId: string; jobName: string; error: string }) => Promise<void>;
}

export interface JobOptions {
  /** The queue's retry limit: a failure below it is "retrying", at it "failed". */
  retryLimit: number;
  /** Frequent housekeeping jobs (the heartbeat) record failures only. */
  recordSuccess?: boolean;
}

export function wrapHandler<T extends JobPayload>(
  name: string,
  deps: RunnerDeps,
  options: JobOptions,
  handler: JobHandler<T>,
) {
  const { log } = deps;
  const record = async (event: Omit<JobEventInput, 'jobName' | 'traceId' | 'tenantId' | 'parentJobId'>) => {
    const ctx = getContext()!;
    try {
      await recordJobEvent(deps.system(), {
        ...event,
        jobName: name,
        traceId: ctx.traceId,
        tenantId: ctx.tenantId ?? null,
        parentJobId: ctx.parentJobId ?? null,
      });
    } catch (err) {
      log.warn({ event: 'job_events.write_failed', err });
    }
  };
  const recordError = async (err: unknown, attempt: number, final: boolean) => {
    const ctx = getContext()!;
    const { type, message, stack } = describeError(err);
    try {
      await recordErrorEvent(deps.system(), {
        fingerprint: errorFingerprint({ type, message, stack }),
        tenantId: ctx.tenantId ?? null,
        traceId: ctx.traceId,
        service: 'worker',
        kind: 'job',
        message: `${type}: ${message}`,
        stack: stack ?? null,
        context: { job: name, jobId: ctx.job?.id, attempt, final },
      });
    } catch (writeErr) {
      log.warn({ event: 'error_events.write_failed', err: writeErr });
    }
  };

  return async (jobs: Job<T>[]): Promise<void> => {
    for (const job of jobs) {
      const data = (job.data ?? {}) as T;
      const attempt = job.retryCount + 1;
      await runWithContext(
        {
          traceId: data.traceId ?? newTraceId(),
          tenantId: data.tenantId ?? null,
          parentJobId: data.parentJobId ?? null,
          job: { name, id: job.id, attempt },
        },
        async () => {
          const held = data.tenantId && deps.hold ? await deps.hold.paused(data.tenantId) : null;
          if (held && deps.hold) {
            await deps.hold.defer(name, data, job.id, held);
            log.info({ event: 'job.held', reason: held });
            return;
          }
          if (data.tenantId && deps.debugging)
            annotateContext({ debug: await deps.debugging(data.tenantId).catch(() => false) });
          const started = Date.now();
          log.debug({ event: 'job.started' });
          if (options.recordSuccess !== false) await record({ jobId: job.id, status: 'started', attempt });
          try {
            await handler(job);
            const durationMs = Date.now() - started;
            log.info({ event: 'job.succeeded', durationMs });
            if (options.recordSuccess !== false) {
              await record({ jobId: job.id, status: 'succeeded', attempt, durationMs });
            }
          } catch (err) {
            const durationMs = Date.now() - started;
            const final = job.retryCount >= options.retryLimit;
            log[final ? 'error' : 'warn']({ event: final ? 'job.failed' : 'job.retrying', durationMs, err });
            await record({
              jobId: job.id,
              status: final ? 'failed' : 'retrying',
              attempt,
              durationMs,
              error: describeError(err).message,
            });
            await recordError(err, attempt, final);
            if (final && data.tenantId && deps.attention)
              await deps.attention({
                tenantId: data.tenantId,
                jobName: name,
                error: describeError(err).message,
              });
            throw err;
          }
        },
      );
    }
  };
}
