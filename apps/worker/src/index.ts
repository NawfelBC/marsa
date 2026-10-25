import { EnvError, loadEnv } from '@marsa/core/env';
import { opsThresholds, type DeepPartial, type OpsThresholds } from '@marsa/core/ops/alerts';
import { createLogger } from '@marsa/observability';
import { createWorker } from './worker';

let env;
try {
  env = loadEnv();
} catch (err) {
  if (err instanceof EnvError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}

const log = createLogger({
  service: 'worker',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
const worker = createWorker({
  databaseUrl: env.DATABASE_URL,
  log,
  version: env.MARSA_VERSION,
  healthPort: env.WORKER_HEALTH_PORT,
  alerts: {
    notifierEnv: env,
    appUrl: env.APP_URL,
    thresholds: opsThresholds(env.OPS_THRESHOLDS_JSON as DeepPartial<OpsThresholds> | undefined),
  },
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ event: 'worker.stopping', signal });
  try {
    await worker.stop();
    process.exit(0);
  } catch (err) {
    log.error({ event: 'worker.stop_failed', err });
    process.exit(1);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await worker.start();
} catch (err) {
  log.fatal({ event: 'worker.start_failed', err });
  process.exit(1);
}
