import 'server-only';
import { acceptTraceId } from '@marsa/core/trace';
import { getContext, runWithContext, type RunContext } from '@marsa/observability';
import { headers } from 'next/headers';
import { clientIpFrom } from './auth-policy';
import { env } from './server';

/**
 * Runs a route handler or server action inside the request's run context, so every log line, audit row
 * and enqueued job carries the traceId the proxy assigned (07-observability §1.2). Nested calls reuse the
 * outer context.
 */
export async function withRequestContext<T>(
  fn: () => Promise<T>,
  extra: Partial<RunContext> = {},
): Promise<T> {
  if (getContext()) return fn();
  const incoming = (await headers()).get('x-trace-id');
  return runWithContext({ ...extra, traceId: acceptTraceId(incoming) }, fn);
}

/** Wraps a server action so everything it does shares the request's traceId. */
export function tracedAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => withRequestContext(() => fn(...args));
}

/** The client IP for audit rows (see clientIpFrom). */
export async function requestIp(): Promise<string | null> {
  return clientIpFrom((await headers()).get('x-forwarded-for'), env().TRUSTED_PROXY_HOPS);
}
