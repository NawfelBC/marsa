import { EnvError, loadEnv } from '@marsa/core/env';
import { acceptTraceId } from '@marsa/core/trace';
import { createLogger, runWithContext, type Logger } from '@marsa/observability';
import type { Instrumentation } from 'next';
import { createEmbeddedWorker } from './lib/embedded-worker';
import { loggablePath } from './lib/loggable-path';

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
  if (env.RUN_WORKER_IN_WEB) startEmbeddedWorker(log);
} catch (err) {
  if (err instanceof EnvError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}

// The demo's single container (RUN_WORKER_IN_WEB): the worker runs beside Next.js and is stopped first
// when Container Apps scales the replica down. NEXT_MANUAL_SIG_HANDLE=true leaves the signals to us;
// without it Next.js exits at once and the worker is killed mid-job.
function startEmbeddedWorker(logger: Logger) {
  const worker = createEmbeddedWorker({ log: logger });
  if (!worker.start()) return;
  if (process.env.NEXT_MANUAL_SIG_HANDLE !== 'true') {
    logger.warn(
      { event: 'web.worker_signals' },
      'RUN_WORKER_IN_WEB without NEXT_MANUAL_SIG_HANDLE=true: the worker cannot stop gracefully',
    );
  }
  let stopping = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.info({ event: 'web.stopping', signal });
    void worker.stop().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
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
      path: loggablePath(request.path),
      routeType: context.routeType,
      routePath: context.routePath,
      err,
    });
    // Loaded lazily: the database client is only needed once something has failed.
    const { controlFlowStatus, logError, logRequest } = await import('./lib/observe');
    if (controlFlowStatus(err) !== null) return;
    const path = loggablePath(request.path.split('?')[0] ?? request.path);
    const recorded = await logError(err, `request.${context.routeType}`, {
      method: request.method,
      path,
      routePath: context.routePath,
      digest,
    });
    if (recorded) await logRequest({ method: request.method, path, status: 500, durationMs: null });
  });
}
