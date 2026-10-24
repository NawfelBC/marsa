import { runMigrations } from '../src/migrate';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';

export default async function setup(): Promise<void> {
  await runMigrations(TEST_DATABASE_URL);
}
