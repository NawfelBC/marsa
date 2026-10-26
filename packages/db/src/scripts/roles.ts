import { loadEnv } from '@marsa/core/env';
import { createLogger } from '@marsa/observability';
import { createDb } from '../client';
import { ensureAppRole } from '../roles';

// `pnpm db:roles`: run by the migration job as the administrator, after the migrations (B88).

const env = loadEnv();
const log = createLogger({ service: 'script', env: env.APP_ENV, level: env.LOG_LEVEL });
const password = process.env.APP_DB_PASSWORD;
if (!password) {
  log.fatal({ event: 'db.roles.failed' }, 'APP_DB_PASSWORD is required');
  process.exit(1);
}
const handle = createDb(env.DATABASE_URL, { max: 1, applicationName: 'marsa-roles' });
try {
  await ensureAppRole(handle.db, password);
  log.info({ event: 'db.roles.done' }, 'The app role and its grants are in place');
} finally {
  await handle.close();
}
