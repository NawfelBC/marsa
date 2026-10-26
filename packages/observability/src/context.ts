import { AsyncLocalStorage } from 'node:async_hooks';
import { newTraceId, type TraceId } from '@marsa/core/trace';

// The ambient context of one unit of work (request, job, scheduled run). Every log line and every
// audit/AI row reads its traceId from here (07-observability §1.2).

export interface JobInfo {
  name: string;
  id: string;
  attempt: number;
}

export interface RunContext {
  traceId: TraceId;
  tenantId?: string | null;
  userId?: string | null;
  job?: JobInfo | null;
  parentJobId?: string | null;
  crewRole?: string | null;
  /** The operator turned on debug logs for this tenant (07 §2.2): debug lines are written for this work. */
  debug?: boolean;
}

// Process-wide (like the database handle registry, B39): Next bundles route handlers apart from pages,
// and a queue client created by one bundle must see the context set by another.
const globalForContext = globalThis as unknown as { __marsaRunContext?: AsyncLocalStorage<RunContext> };
const storage = (globalForContext.__marsaRunContext ??= new AsyncLocalStorage<RunContext>());

/** Runs `fn` inside a context. Nested calls inherit fields from the outer context unless overridden. */
export function runWithContext<T>(context: Partial<RunContext>, fn: () => T): T {
  const outer = storage.getStore();
  const merged: RunContext = {
    ...outer,
    ...context,
    traceId: context.traceId ?? outer?.traceId ?? newTraceId(),
  };
  return storage.run(merged, fn);
}

export function getContext(): RunContext | undefined {
  return storage.getStore();
}

/** The current traceId, or a fresh one when called outside any context (process-level work). */
export function currentTraceId(): TraceId {
  return storage.getStore()?.traceId ?? newTraceId();
}

/**
 * Adds who is acting to the current context once it is known (the session is read after the context
 * starts), so later log lines and the request log carry the user and tenant.
 */
export function annotateContext(fields: Pick<RunContext, 'tenantId' | 'userId' | 'debug'>): void {
  const store = storage.getStore();
  if (store) Object.assign(store, fields);
}
