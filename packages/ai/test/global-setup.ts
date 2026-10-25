import { runMigrations } from '@marsa/db/admin';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';

export default async function setup(): Promise<void> {
  await runMigrations(url);
}
