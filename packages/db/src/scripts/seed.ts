import { anchorFromInstant, parseAnchor } from '@marsa/core/anchor';
import { loadEnv } from '@marsa/core/env';
import { DEMO_TENANT } from '@marsa/fixtures';
import { createLogger } from '@marsa/observability';
import { createDb } from '../client';
import { seedDemo } from '../seed';

// `pnpm db:seed [--anchor=2026-10-27[T09:46]] [--no-working-day]`
// Without --anchor, "today" is now (moved to the latest working day unless --no-working-day, 09 §1.3).

const env = loadEnv();
const log = createLogger({
  service: 'script',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
const args = process.argv.slice(2);
const anchorArg = args.find((a) => a.startsWith('--anchor='))?.split('=')[1];
const anchor = anchorArg
  ? parseAnchor(anchorArg, DEMO_TENANT.timezone)
  : anchorFromInstant(new Date(), DEMO_TENANT.timezone, { workingDay: !args.includes('--no-working-day') });

// The seed wipes the demo tenant and resets the operator's password: never on a production database.
if (env.APP_ENV === 'production') {
  log.fatal({ event: 'db.seed.failed' }, 'The demo seed never runs with APP_ENV=production.');
  process.exit(1);
}

if (!env.DEMO_PASSWORD) {
  log.fatal(
    { event: 'db.seed.failed' },
    'DEMO_PASSWORD is required to seed the demo users (run `pnpm env:init`).',
  );
  process.exit(1);
}

const handle = createDb(env.DATABASE_URL, { max: 2, applicationName: 'marsa-seed' });
const started = Date.now();
try {
  const result = await seedDemo(handle.db, {
    anchor,
    password: env.DEMO_PASSWORD,
    seed: env.DEMO_SEED,
    // A deployed demo's operator keeps their own password: DEMO_PASSWORD is the demo users'.
    keepOperatorPassword: env.APP_ENV === 'demo',
    ...(env.DEMO_OPERATOR_EMAIL ? { operatorEmail: env.DEMO_OPERATOR_EMAIL } : {}),
  });
  log.info(
    {
      event: 'db.seed.completed',
      durationMs: Date.now() - started,
      anchor,
      tenantId: result.tenantId,
      users: Object.keys(result.users).length,
    },
    `Demo seeded for ${anchor.date} ${anchor.time} (${anchor.timeZone})`,
  );
} finally {
  await handle.close();
}
