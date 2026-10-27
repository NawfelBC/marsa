import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from './client';
import { ensureAppRole } from './roles';
import { TEST_DATABASE_URL } from '../test/db';

// The app role (B88): it reads and writes data, and cannot touch the audit trail's append-only rule.

const admin = createDb(TEST_DATABASE_URL, { max: 1 });
afterAll(() => admin.close());

describe('the application database role', () => {
  it('writes data but cannot alter tables or disable the audit trigger', async () => {
    const password = randomBytes(18).toString('hex');
    // A database from before the CREATE grant (the role and its grants outlive a test run).
    await admin.db.execute(sql`
      do $$ begin
        if exists (select 1 from pg_roles where rolname = 'marsa_app') then
          execute format('revoke create on database %I from marsa_app', current_database());
        end if;
      end $$`);
    await ensureAppRole(admin.db, password);
    await ensureAppRole(admin.db, password); // idempotent
    const url = new URL(TEST_DATABASE_URL);
    url.username = 'marsa_app';
    url.password = password;
    const app = createDb(url.toString(), { max: 1 });
    try {
      const rows = await app.db.execute(sql`select count(*) from tenants`);
      expect(rows.rows).toHaveLength(1);
      await expect(app.db.execute(sql`alter table audit_log disable trigger all`)).rejects.toThrow();
      await expect(app.db.execute(sql`drop table audit_log`)).rejects.toThrow();
      // The readiness probe's migration check, as the web app runs it.
      const journal = await app.db.execute<{ latest: string | null }>(
        sql`select max(created_at)::text as latest from drizzle.__drizzle_migrations`,
      );
      expect(journal.rows[0]?.latest).toBeTruthy();
      await expect(app.db.execute(sql`delete from drizzle.__drizzle_migrations`)).rejects.toThrow();
      // pg-boss's start, as the worker runs it with the app role's credentials.
      await app.db.execute(sql`create schema if not exists pgboss`);
      await app.db.execute(sql`create table if not exists pgboss.role_check (id int)`);
      await app.db.execute(sql`drop table pgboss.role_check`);
    } finally {
      await app.close();
    }
    await expect(ensureAppRole(admin.db, "x'; drop table tenants; --")).rejects.toThrow(/APP_DB_PASSWORD/);
  });
});
