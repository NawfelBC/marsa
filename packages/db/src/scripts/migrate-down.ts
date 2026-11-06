import { loadEnv } from '@marsa/core/env';
import { createLogger } from '@marsa/observability';
import { runDownMigration } from '../migrate';

// `pnpm --filter @marsa/db migrate:down 0039`: reverses one migration that has a down script.
const env = loadEnv();
const log = createLogger({ service: 'script', env: env.APP_ENV, level: env.LOG_LEVEL, pretty: true });
const prefix = process.argv[2];
if (!prefix) {
  log.error(
    { event: 'db.migrate.down.usage' },
    'Usage: pnpm --filter @marsa/db migrate:down <number, e.g. 0039>',
  );
  process.exit(1);
}
const file = await runDownMigration(env.DATABASE_URL, prefix);
log.info({ event: 'db.migrate.down', file }, `Reversed ${file}`);
