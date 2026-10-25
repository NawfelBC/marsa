import type { JobEventStatus, Service } from '@marsa/core/enums';
import { unwrap, type SystemDb } from './scope';
import { errorEvents, jobEvents, requestLog } from './schema';

// Technical records for the operator console (07 §3): job runs, mutating requests and errors. They are
// written by the job runner, the request wrappers and the error hooks with the tenant of the work (or
// none), never read by client screens.

export interface JobEventInput {
  tenantId: string | null;
  jobName: string;
  jobId: string;
  parentJobId: string | null;
  status: JobEventStatus;
  attempt: number;
  durationMs?: number | null;
  error?: string | null;
  note?: string | null;
  traceId: string;
}

export async function recordJobEvent(system: SystemDb, input: JobEventInput): Promise<void> {
  // cross-tenant: the worker records events for every tenant's jobs.
  await unwrap(system)
    .insert(jobEvents)
    .values({ ...input, error: input.error?.slice(0, 4000) ?? null });
}

export interface RequestLogInput {
  tenantId: string | null;
  userId: string | null;
  traceId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number | null;
}

export async function recordRequest(system: SystemDb, input: RequestLogInput): Promise<void> {
  // cross-tenant: one log for all requests, signed in or not.
  await unwrap(system)
    .insert(requestLog)
    .values({ ...input, path: input.path.slice(0, 500) });
}

export interface ErrorEventInput {
  fingerprint: string;
  tenantId: string | null;
  traceId: string | null;
  service: Service;
  kind: string;
  message: string;
  stack?: string | null;
  context?: Record<string, unknown>;
}

export async function recordErrorEvent(system: SystemDb, input: ErrorEventInput): Promise<void> {
  // cross-tenant: errors are grouped across tenants for the operator.
  await unwrap(system)
    .insert(errorEvents)
    .values({
      ...input,
      message: input.message.slice(0, 2000),
      stack: input.stack?.slice(0, 8000) ?? null,
      context: input.context ?? {},
    });
}
