import { CANONICAL_ANCHOR } from '@marsa/core/anchor';
import { createDb, runMigrations, seedDemo } from '@marsa/db/admin';
import { ensureQueueSchema } from '@marsa/jobs';
import { E2E_PASSWORD, TEST_DATABASE_URL } from './env';

// Every E2E run starts from the canonical demo state (10-testing §3.4).
export default async function globalSetup() {
  await runMigrations(TEST_DATABASE_URL);
  await ensureQueueSchema(TEST_DATABASE_URL);
  const handle = createDb(TEST_DATABASE_URL, { max: 1 });
  try {
    await seedDemo(handle.db, { anchor: CANONICAL_ANCHOR, password: E2E_PASSWORD });
  } finally {
    await handle.close();
  }
}
