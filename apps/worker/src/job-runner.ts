import { newTraceId } from '@marsa/core/trace';
import { runWithContext, type Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';

// Every job carries { tenantId?, traceId?, ... } (04-architecture §5). The wrapper restores the trace
// context so logs, audit rows and AI calls made by the handler share the job's traceId.

export interface JobPayload {
  traceId?: string;
  tenantId?: string | null;
  parentJobId?: string | null;
}

export type JobHandler<T extends JobPayload> = (job: Job<T>) => Promise<void>;

export function wrapHandler<T extends JobPayload>(name: string, log: Logger, handler: JobHandler<T>) {
  return async (jobs: Job<T>[]): Promise<void> => {
    for (const job of jobs) {
      const data = (job.data ?? {}) as T;
      await runWithContext(
        {
          traceId: data.traceId ?? newTraceId(),
          tenantId: data.tenantId ?? null,
          parentJobId: data.parentJobId ?? null,
          job: { name, id: job.id, attempt: job.retryCount + 1 },
        },
        async () => {
          const started = Date.now();
          log.debug({ event: 'job.started' });
          try {
            await handler(job);
            log.info({ event: 'job.succeeded', durationMs: Date.now() - started });
          } catch (err) {
            log.error({ event: 'job.failed', durationMs: Date.now() - started, err });
            throw err;
          }
        },
      );
    }
  };
}
