import { createDb, runMigrations, seedDemo } from '@marsa/db/admin';
import { ensureQueueSchema } from '@marsa/jobs';
import { sql } from 'drizzle-orm';
import { E2E_PASSWORD } from './env';
import { SCENARIOS_DATABASE_URL, scenarioAnchor } from './scenarios-env';

// A fresh scenario database with the demo seeded at the (possibly shifted) anchor. The demo clock then
// runs from that anchor in real time, as it does after "Reset" on /ops/demo.
export default async function scenariosSetup() {
  const url = new URL(SCENARIOS_DATABASE_URL);
  const name = url.pathname.slice(1);
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected scenario database name: ${name}`);
  url.pathname = '/postgres';
  const admin = createDb(url.toString(), { max: 1 });
  try {
    const found = await admin.db.execute(sql`select 1 from pg_database where datname = ${name}`);
    if (found.rows.length === 0) await admin.db.execute(sql.raw(`create database ${name}`));
  } finally {
    await admin.close();
  }
  const reset = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    await reset.db.execute(
      sql.raw(
        'create extension if not exists vector; drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade;',
      ),
    );
  } finally {
    await reset.close();
  }
  await runMigrations(SCENARIOS_DATABASE_URL);
  await ensureQueueSchema(SCENARIOS_DATABASE_URL);
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    await seedDemo(handle.db, { anchor: scenarioAnchor(), password: E2E_PASSWORD });
  } finally {
    await handle.close();
  }
}
