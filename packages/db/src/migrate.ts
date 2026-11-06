import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createDb } from './client';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));

/** Applies every pending SQL migration in `packages/db/migrations`. Safe to run repeatedly. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const handle = createDb(databaseUrl, { max: 1, applicationName: 'marsa-migrate' });
  try {
    await migrate(handle.db, { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await handle.close();
  }
}

/** The statements of a migration file, as drizzle splits them. */
export function migrationStatements(sqlText: string): string[] {
  return sqlText
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Reverses one migration with its hand-written script in `migrations/down/` (only those that have one,
 * e.g. 0039), in one transaction: all of it or nothing. The script also makes the migrator forget it.
 */
export async function runDownMigration(databaseUrl: string, prefix: string): Promise<string> {
  const folder = join(MIGRATIONS_FOLDER, 'down');
  const file = readdirSync(folder).find((f) => f.startsWith(prefix) && f.endsWith('.down.sql'));
  if (!file) throw new Error(`No down migration starting with ${prefix} in migrations/down`);
  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'marsa-migrate-down' });
  await client.connect();
  try {
    await client.query('begin');
    for (const statement of migrationStatements(readFileSync(join(folder, file), 'utf8')))
      await client.query(statement);
    await client.query('commit');
    return file;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    await client.end();
  }
}
