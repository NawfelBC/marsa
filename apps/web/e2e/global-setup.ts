import { CANONICAL_ANCHOR } from '@marsa/core/anchor';
import { createDb, runMigrations, seedDemo } from '@marsa/db/admin';
import { ensureQueueSchema } from '@marsa/jobs';
import { sql } from 'drizzle-orm';
import { E2E_PASSWORD, TEST_DATABASE_URL } from './env';

// Every E2E run starts from an empty test database with the canonical demo state (10-testing §3.4).
// Emptying it keeps runs comparable: tenants left by earlier runs would otherwise pile up (thousands
// locally) and slow the operator console's cross-tenant pages.
export default async function globalSetup() {
  const reset = createDb(TEST_DATABASE_URL, { max: 1 });
  try {
    await reset.db.execute(
      sql.raw(
        'drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade;',
      ),
    );
  } finally {
    await reset.close();
  }
  await runMigrations(TEST_DATABASE_URL);
  await ensureQueueSchema(TEST_DATABASE_URL);
  const handle = createDb(TEST_DATABASE_URL, { max: 1 });
  try {
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: E2E_PASSWORD });
  } finally {
    await handle.close();
  }
}
