import { loadEnv } from '@marsa/core/env';
import { createLogger } from '@marsa/observability';

// Entry point for `pnpm db:seed`. The demo seed is built from M1 (seed v1) to M10 (full seed, 09-demo.md).
const env = loadEnv();
const log = createLogger({
  service: 'script',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
log.info(
  { event: 'db.seed.skipped' },
  'Nothing to seed yet: seed v1 (operator, demo tenant, users) arrives in milestone M1.',
);
