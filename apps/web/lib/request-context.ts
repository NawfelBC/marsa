import 'server-only';
import { DEMO_AI_LIMIT_REACHED } from '@marsa/core/copy';
import { acceptTraceId } from '@marsa/core/trace';
import { getContext, runWithContext, type RunContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { clientIpFrom } from './auth-policy';
import { loggablePath } from './loggable-path';
import { controlFlowStatus, logError, logRequest, shouldLog } from './observe';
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

/**
 * Wraps a server action so everything it does shares the request's traceId, and records it in the
 * request log (actions always mutate) and any failure in error_events.
 */
export function tracedAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> =>
    withRequestContext(async () => {
      const path = (await headers()).get(PATH_HEADER) ?? 'action';
      // The phone keeps the other tabs fetched ahead for 30 s (B213). After any change in the app they must
      // not open with what they showed before it, and an action that ends in redirect() revalidates nothing
      // of its own; this flag makes the browser drop them (it is sent even when the action redirects).
      if (path.startsWith('/app')) revalidatePath('/app', 'layout');
      return observed('POST', loggablePath(path), 'action', async () => {
        const result = await fn(...args).catch((error: unknown) => {
          // The demo's daily AI cap (B94) is expected: back to the page, whose banner says so, instead of
          // the error page.
          if (error instanceof Error && error.message === DEMO_AI_LIMIT_REACHED && path.startsWith('/app'))
            redirect(path);
          throw error;
        });
        return { result, status: 200 };
      });
    });
}

/** Wraps a route handler: trace context, request log for mutations and failures, error events. */
export function tracedRoute<Req extends Request, A extends unknown[]>(
  handler: (request: Req, ...rest: A) => Promise<Response>,
) {
  return (request: Req, ...rest: A): Promise<Response> =>
    withRequestContext(() =>
      observed(request.method, loggablePath(new URL(request.url).pathname), 'route', async () => {
        const response = await handler(request, ...rest);
        return { result: response, status: response.status };
      }),
    );
}

/** The page path the proxy saw (server actions post to the page's URL). */
export const PATH_HEADER = 'x-marsa-path';

async function observed<R>(
  method: string,
  path: string,
  kind: 'action' | 'route',
  run: () => Promise<{ result: R; status: number }>,
): Promise<R> {
  const started = Date.now();
  const done = (status: number) =>
    shouldLog(method, status)
      ? logRequest({ method, path, status, durationMs: Date.now() - started })
      : Promise.resolve();
  try {
    const { result, status } = await run();
    await done(status);
    return result;
  } catch (err) {
    const status = controlFlowStatus(err);
    if (status === null) await logError(err, kind, { method, path });
    await done(status ?? 500);
    throw err;
  }
}

/** The client IP for audit rows (see clientIpFrom). */
export async function requestIp(): Promise<string | null> {
  return clientIpFrom((await headers()).get('x-forwarded-for'), env().TRUSTED_PROXY_HOPS);
}
