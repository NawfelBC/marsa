import { EnvError, loadEnv } from '@marsa/core/env';
import { acceptTraceId } from '@marsa/core/trace';
import { createLogger, runWithContext, type Logger } from '@marsa/observability';
import type { Instrumentation } from 'next';

let log: Logger | undefined;

// Validate the environment so a misconfigured deploy fails fast instead of serving errors.
try {
  const env = loadEnv();
  log = createLogger({
    service: 'web',
    env: env.APP_ENV,
    level: env.LOG_LEVEL,
    pretty: env.APP_ENV === 'development',
  });
  log.info(
    { event: 'web.started', version: env.MARSA_VERSION, commit: env.MARSA_COMMIT },
    'Marsa web started',
  );
} catch (err) {
  if (err instanceof EnvError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}

type RequestErrorArgs = Parameters<Instrumentation.onRequestError>;

export async function logRequestError(
  err: RequestErrorArgs[0],
  request: RequestErrorArgs[1],
  context: RequestErrorArgs[2],
) {
  const header = request.headers['x-trace-id'];
  const traceId = acceptTraceId(Array.isArray(header) ? header[0] : header);
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String(err.digest) : undefined;
  await runWithContext({ traceId }, async () => {
    log?.error({
      event: 'web.request_error',
      digest,
      method: request.method,
      path: request.path,
      routeType: context.routeType,
      routePath: context.routePath,
      err,
    });
    // Loaded lazily: the database client is only needed once something has failed.
    const { controlFlowStatus, logError, logRequest } = await import('./lib/observe');
    if (controlFlowStatus(err) !== null) return;
    const path = request.path.split('?')[0] ?? request.path;
    const recorded = await logError(err, `request.${context.routeType}`, {
      method: request.method,
      path,
      routePath: context.routePath,
      digest,
    });
    if (recorded) await logRequest({ method: request.method, path, status: 500, durationMs: null });
  });
}
