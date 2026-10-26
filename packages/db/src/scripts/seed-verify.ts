import { CANONICAL_ANCHOR } from '@marsa/core/anchor';
import { loadEnv } from '@marsa/core/env';
import { weekdayOf } from '@marsa/core/time';
import { createLogger } from '@marsa/observability';
import { createDb } from '../client';
import { verifyDemoSeed } from '../seed/verify';

// `pnpm seed:verify [--test]`: checks the demo tenant against 09 §1.5. The canonical numbers hold for a
// seed at the canonical time of day (09:46); seed with `pnpm db:seed --anchor=<date>T09:46` first.

const env = loadEnv();
const log = createLogger({
  service: 'script',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
const url = process.argv.includes('--test')
  ? (process.env.TEST_DATABASE_URL ?? env.DATABASE_URL)
  : env.DATABASE_URL;
const handle = createDb(url, { max: 2, applicationName: 'marsa-seed-verify' });
try {
  const { anchor, differences, dateDependent } = await verifyDemoSeed(handle);
  if (dateDependent.length > 0)
    log.info(
      { event: 'seed.verify.date_dependent', items: dateDependent.map((d) => d.item) },
      `${dateDependent.length} values tied to a calendar period differ on this anchor and were not compared`,
    );
  if (weekdayOf(anchor.date) !== weekdayOf(CANONICAL_ANCHOR.date)) {
    log.warn(
      { event: 'seed.verify.anchor', anchor },
      `Seeded on a ${weekdayOf(anchor.date)}; the canonical week figures assume a Tuesday. Week-based differences below may only reflect the weekday.`,
    );
  }
  if (anchor.time !== CANONICAL_ANCHOR.time) {
    log.warn(
      { event: 'seed.verify.anchor', anchor },
      `Seeded at ${anchor.time}; canonical values are defined at ${CANONICAL_ANCHOR.time}. Differences below may only reflect the time of day.`,
    );
  }
  if (differences.length > 0) {
    for (const d of differences) log.error({ event: 'seed.verify.difference', ...d }, d.item);
    log.fatal(
      { event: 'seed.verify.failed', count: differences.length },
      `${differences.length} canonical values differ`,
    );
    process.exitCode = 1;
  } else {
    log.info({ event: 'seed.verify.passed', anchor }, 'Every canonical value matches 09 §1.5');
  }
} finally {
  await handle.close();
}
