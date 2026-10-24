import { loadEnv } from '@marsa/core/env';
import { createLogger } from '@marsa/observability';
import { runMigrations } from '../migrate';

const env = loadEnv();
const log = createLogger({
  service: 'script',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
const started = Date.now();
await runMigrations(env.DATABASE_URL);
log.info({ event: 'db.migrate.completed', durationMs: Date.now() - started }, 'Migrations applied');
