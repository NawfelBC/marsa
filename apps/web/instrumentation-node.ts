import { EnvError, loadEnv } from '@marsa/core/env';
import { createLogger } from '@marsa/observability';

// Validate the environment so a misconfigured deploy fails fast instead of serving errors.
try {
  const env = loadEnv();
  createLogger({
    service: 'web',
    env: env.APP_ENV,
    level: env.LOG_LEVEL,
    pretty: env.APP_ENV === 'development',
  }).info(
    { event: 'web.started', version: process.env.MARSA_VERSION, commit: process.env.MARSA_COMMIT },
    'Marsa web started',
  );
} catch (err) {
  if (err instanceof EnvError) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
  throw err;
}
