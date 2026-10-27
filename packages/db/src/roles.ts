import { sql } from 'drizzle-orm';
import type { Database } from './client';

// The application's database role (04-architecture §12, B88): the apps read and write data in `public`
// but cannot change tables, triggers or functions, so the audit trail's append-only rule holds even
// against the app's own credentials. Migrations keep running as the administrator, who owns the tables.
// pg-boss manages its own schema: the role has every right in `pgboss` and creates its tables.

export const APP_ROLE = 'marsa_app';

export async function ensureAppRole(db: Database, password: string): Promise<void> {
  if (!/^[A-Za-z0-9]{16,128}$/.test(password))
    throw new Error('APP_DB_PASSWORD must be 16+ letters and digits');
  const role = sql.identifier(APP_ROLE);
  const literal = sql.raw(`'${password}'`);
  const exists = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from pg_roles where rolname = ${APP_ROLE}) as found`,
  );
  const found = exists.rows[0]?.found === true;
  try {
    // Only a superuser may restate SUPERUSER, and a managed server's administrator is not one: the
    // attributes are set when the role is made; later runs refresh the password only.
    await db.execute(
      found
        ? sql`alter role ${role} with login password ${literal}`
        : sql`create role ${role} with login password ${literal} nosuperuser nocreatedb nocreaterole`,
    );
  } catch (err) {
    // The failed statement carries the password: only the database's reason may reach the logs.
    const reason = err instanceof Error && err.cause instanceof Error ? err.cause.message : 'unknown error';
    throw new Error(
      `Could not ${found ? 'update' : 'create'} the ${APP_ROLE} role: ${reason}`.replaceAll(password, '***'),
    );
  }
  const [{ name }] = (await db.execute<{ name: string }>(sql`select current_database() as name`)).rows as [
    { name: string },
  ];
  await db.execute(sql`grant connect on database ${sql.identifier(name)} to ${role}`);
  await db.execute(sql`grant usage on schema public to ${role}`);
  await db.execute(sql`grant select, insert, update, delete on all tables in schema public to ${role}`);
  await db.execute(sql`grant usage, select on all sequences in schema public to ${role}`);
  await db.execute(sql`grant execute on all functions in schema public to ${role}`);
  // Tables later migrations create get the same grants.
  await db.execute(
    sql`alter default privileges in schema public grant select, insert, update, delete on tables to ${role}`,
  );
  await db.execute(
    sql`alter default privileges in schema public grant usage, select on sequences to ${role}`,
  );
  await db.execute(sql`alter default privileges in schema public grant execute on functions to ${role}`);
  // Readiness reads the migration journal (readiness.ts): read-only, and only that table.
  await db.execute(sql`create schema if not exists drizzle`);
  await db.execute(sql`grant usage on schema drizzle to ${role}`);
  const journal = await db.execute<{ found: boolean }>(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as found`,
  );
  if (journal.rows[0]?.found) {
    await db.execute(sql`grant select on drizzle.__drizzle_migrations to ${role}`);
  }
  // pg-boss starts with `create schema if not exists pgboss`, and Postgres checks the database's CREATE
  // privilege before it looks for the schema, so the role needs it. It cannot alter `public`'s tables.
  await db.execute(sql`grant create on database ${sql.identifier(name)} to ${role}`);
  await db.execute(sql`create schema if not exists pgboss`);
  await db.execute(sql`grant all on schema pgboss to ${role}`);
  await db.execute(sql`grant all on all tables in schema pgboss to ${role}`);
  await db.execute(sql`grant all on all sequences in schema pgboss to ${role}`);
  await db.execute(sql`alter default privileges in schema pgboss grant all on tables to ${role}`);
  await db.execute(sql`alter default privileges in schema pgboss grant all on sequences to ${role}`);
}
