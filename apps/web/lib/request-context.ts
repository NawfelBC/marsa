import 'server-only';
import { acceptTraceId } from '@marsa/core/trace';
import { runWithContext, type RunContext } from '@marsa/observability';
import { headers } from 'next/headers';

/**
 * Runs a route handler or server action inside the request's run context, so every log line, audit row
 * and enqueued job carries the traceId the proxy assigned (07-observability §1.2).
 */
export async function withRequestContext<T>(
  fn: () => Promise<T>,
  extra: Partial<RunContext> = {},
): Promise<T> {
  const incoming = (await headers()).get('x-trace-id');
  return runWithContext({ ...extra, traceId: acceptTraceId(incoming) }, fn);
}
