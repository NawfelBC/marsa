import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_FOLDER, runDownMigration, runMigrations } from './migrate';
import { TEST_DATABASE_URL } from '../test/db';

// Migration 0039 (B271) on a copy of data as it was before it: each supplier email becomes a contact, the
// first the default, nothing else changes; the down script puts everything back; it applies again.
// A throwaway database, migrated to 0038 the way production was.

const dbName = `marsa_mig_${Date.now().toString(36)}`;
const adminUrl = TEST_DATABASE_URL.replace(/\/[^/]+$/, '/postgres');
const url = TEST_DATABASE_URL.replace(/\/[^/]+$/, `/${dbName}`);
let client: pg.Client;
const q = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await client.query<T>(sql, params)).rows;

const T = '00000000-0000-4000-8000-000000000001';
const T2 = '00000000-0000-4000-8000-000000000002';
const org = {
  agent: '10000000-0000-4000-8000-000000000001',
  carrier: '10000000-0000-4000-8000-000000000002',
  withPrimary: '10000000-0000-4000-8000-000000000003',
  customer: '10000000-0000-4000-8000-000000000004',
  noEmail: '10000000-0000-4000-8000-000000000005',
  roleSupplier: '10000000-0000-4000-8000-000000000006',
  other: '10000000-0000-4000-8000-000000000007',
};
const existing = {
  carrierOps: '20000000-0000-4000-8000-000000000001',
  primaryPerson: '20000000-0000-4000-8000-000000000002',
  customerPerson: '20000000-0000-4000-8000-000000000003',
};

async function migrateTo0038() {
  const folder = mkdtempSync(join(tmpdir(), 'marsa-mig-'));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: Array<{ tag: string }> };
  journal.entries = journal.entries.filter((e) => e.tag < '0039');
  writeFileSync(journalPath, JSON.stringify(journal));
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: folder });
  } finally {
    await pool.end();
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Data in the shape it had before 0039 (no routing columns), as a live company would have it. */
async function seedBefore() {
  await q(
    `insert into tenants (id, name, slug, ref_prefix) values ($1, 'A', 'mig-a', 'MA'), ($2, 'B', 'mig-b', 'MB')`,
    [T, T2],
  );
  const o = (
    id: string,
    tenant: string,
    kind: string,
    name: string,
    emails: string[],
    roles: string[] = [],
  ) =>
    q(
      `insert into organizations (id, tenant_id, name, name_normalized, kind, roles, emails)
       values ($1, $2, $3, lower($3), $4, $5, $6)`,
      [id, tenant, name, kind, roles, emails],
    );
  await o(org.agent, T, 'partner_agent', 'Najd Gate Logistics', [
    'rates@najd.example',
    'ops@najd.example',
    ' RATES@najd.example ',
  ]);
  await o(org.carrier, T, 'carrier', 'Gulfstream Line', [
    'export@gulfstream.example',
    'ops@gulfstream.example',
  ]);
  await o(org.withPrimary, T, 'supplier', 'Creek Customs', ['desk@creek.example']);
  await o(org.customer, T, 'customer', 'Zenith Electronics', ['ops@zenith.example']);
  await o(org.noEmail, T, 'partner_agent', 'Silent Partner', []);
  await o(org.roleSupplier, T2, 'other', 'Al Wasl Transport', ['dispatch@alwasl.example'], ['supplier']);
  await o(org.other, T2, 'other', 'Notary Office', ['info@notary.example']);
  const c = (
    id: string,
    tenant: string,
    organization: string,
    name: string,
    email: string | null,
    primary: boolean,
  ) =>
    q(
      `insert into contacts (id, tenant_id, organization_id, name, email, is_primary) values ($1, $2, $3, $4, $5, $6)`,
      [id, tenant, organization, name, email, primary],
    );
  // The carrier's second address is already a person on file (in another case): not added twice, and
  // their first address is new, so the new contact is the default.
  await c(existing.carrierOps, T, org.carrier, 'Priya Nair', 'OPS@gulfstream.example', false);
  await c(existing.primaryPerson, T, org.withPrimary, 'Hamad Saif', 'hamad@creek.example', true);
  await c(existing.customerPerson, T, org.customer, 'Li Wei', 'ops@zenith.example', true);
}

const contactsNow = () =>
  q<{
    id: string;
    tenant_id: string;
    organization_id: string;
    name: string;
    email: string | null;
    is_primary: boolean;
  }>(
    `select id, tenant_id, organization_id, name, email, is_primary from contacts order by organization_id, lower(email), id`,
  );
const columnsOf = async (table: string) =>
  (
    await q<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = $1`,
      [table],
    )
  ).map((r) => r.column_name);

describe('migration 0039: supplier contacts (B271)', () => {
  let before: Awaited<ReturnType<typeof contactsNow>> = [];

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    await admin.end();
    await migrateTo0038();
    client = new pg.Client({ connectionString: url });
    await client.connect();
    await seedBefore();
    before = await contactsNow();
  });

  afterAll(async () => {
    await client?.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`drop database if exists ${dbName} with (force)`);
    await admin.end();
  });

  const expectMigrated = async (roundTrip = false) => {
    const rows = await q<{
      organization_id: string;
      name: string;
      email: string;
      is_primary: boolean;
      active: boolean;
      priority: number;
      coverage: unknown;
      added_by: string | null;
    }>(`select organization_id, name, email, is_primary, active, priority, coverage, added_by from contacts`);
    const of = (id: string) =>
      rows
        .filter(
          (r) =>
            r.organization_id === id &&
            r.added_by !== 'person' &&
            !['Faisal Otaibi', 'Ops desk'].includes(r.name),
        )
        .map((r) => [r.email.trim().toLowerCase(), r.is_primary, r.added_by])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    // Two addresses (the third is the first again, spelled differently): two contacts, the first default.
    // After the round trip ops@ is the edited contact, kept as a person's (not added again).
    expect(of(org.agent)).toEqual([
      ...(roundTrip ? [] : [['ops@najd.example', false, 'migration']]),
      ['rates@najd.example', true, 'migration'],
    ]);
    expect(of(org.carrier)).toEqual([
      ['export@gulfstream.example', true, 'migration'],
      ['ops@gulfstream.example', false, null],
    ]);
    // A supplier that already had a default keeps it; its address becomes a contact that is not one.
    expect(of(org.withPrimary)).toEqual([
      ['desk@creek.example', false, 'migration'],
      ['hamad@creek.example', true, null],
    ]);
    // A supplier by role in another company.
    expect(of(org.roleSupplier)).toEqual([['dispatch@alwasl.example', true, 'migration']]);
    // Customers and others are not suppliers: untouched. No email, nothing to add.
    expect(of(org.customer)).toEqual([['ops@zenith.example', true, null]]);
    expect(of(org.other)).toEqual([]);
    expect(of(org.noEmail)).toEqual([]);
    // New contacts are named after the company, active, priority 1, no tags (they cover everything).
    const najd = rows.filter((r) => r.organization_id === org.agent && r.added_by === 'migration');
    expect(najd.every((r) => r.name === 'Najd Gate Logistics' && r.active && r.priority === 1)).toBe(true);
    expect(rows.every((r) => JSON.stringify(r.coverage) === '{}')).toBe(true);
    // Every tenant's contacts stay in their tenant.
    const cross = await q(
      `select 1 from contacts c join organizations o on o.id = c.organization_id where o.tenant_id <> c.tenant_id`,
    );
    expect(cross).toEqual([]);
  };

  it('turns each supplier email into a contact, the first one the default', async () => {
    await runMigrations(url);
    await expectMigrated();
    expect(await columnsOf('rate_request_recipients')).toEqual(
      expect.arrayContaining(['contact_id', 'routing']),
    );
  });

  it('the down script restores the data as it was, keeping contacts people added since', async () => {
    // Use after the migration: a person adds a tagged contact; a request and a message point at a contact
    // the migration made; a supplier no contact fitted is waiting for a pick.
    const [najdDefault] = await q<{ id: string }>(
      `select id from contacts where organization_id = $1 and is_primary`,
      [org.agent],
    );
    await q(
      `insert into contacts (id, tenant_id, organization_id, name, email, coverage, added_by)
       values ('20000000-0000-4000-8000-000000000009', $1, $2, 'Faisal Otaibi', 'faisal@najd.example', '{"legs":["destination_delivery"]}', 'person')`,
      [T, org.agent],
    );
    const [connection] = await q<{ id: string }>(
      `insert into connections (tenant_id, kind, display_name) values ($1, 'demo_email', 'Mail') returning id`,
      [T],
    );
    await q(
      `insert into messages (tenant_id, channel, direction, connection_id, external_id, from_address, contact_id, organization_id)
       values ($1, 'email', 'inbound', $4, 'm-1', 'rates@najd.example', $2, $3)`,
      [T, najdDefault!.id, org.agent, connection!.id],
    );
    const [rr] = await q<{ id: string }>(
      `insert into rate_requests (tenant_id, ref, lane) values ($1, 'RR-1', '{}') returning id`,
      [T],
    );
    await q(
      `insert into rate_request_recipients (tenant_id, rate_request_id, partner_id, contact_id, routing, status)
       values ($1, $2, $3, $4, '{"kind":"matched"}', 'pending'), ($1, $2, $5, null, '{"kind":"needs_pick"}', 'needs_pick')`,
      [T, rr!.id, org.agent, najdDefault!.id, org.carrier],
    );

    // A contact 0039 made that a person then changed is theirs now: kept as a plain contact.
    await q(
      `update contacts set name = 'Ops desk', phone = '+971 4 000 0000' where organization_id = $1 and email = 'ops@najd.example'`,
      [org.agent],
    );
    await runDownMigration(url, '0042');
    await runDownMigration(url, '0041');
    await runDownMigration(url, '0040');
    await runDownMigration(url, '0039');

    const after = await contactsNow();
    const added = after.filter((c) => c.id === '20000000-0000-4000-8000-000000000009');
    expect(added).toHaveLength(1);
    const edited = after.filter((c) => c.name === 'Ops desk');
    expect(edited).toHaveLength(1);
    expect(
      after.filter((c) => c.id !== '20000000-0000-4000-8000-000000000009' && c.name !== 'Ops desk'),
    ).toEqual(before);
    expect(await columnsOf('contacts')).not.toContain('coverage');
    expect(await columnsOf('contacts')).not.toContain('added_by');
    expect(await columnsOf('contacts')).not.toContain('suggestion_dismissed_at');
    expect(await columnsOf('rate_request_recipients')).not.toContain('contact_id');
    expect(await columnsOf('rate_responses')).not.toContain('contact_id');
    const [message] = await q<{ contact_id: string | null }>(`select contact_id from messages`);
    expect(message!.contact_id).toBeNull();
    expect(await q(`select status from rate_request_recipients`)).toEqual([{ status: 'pending' }]);
    // The old status check is back.
    await expect(q(`update rate_request_recipients set status = 'needs_pick'`)).rejects.toThrow(
      /status_check/,
    );
    const applied = await q(`select 1 from drizzle.__drizzle_migrations where created_at = 1793961744744`);
    expect(applied).toEqual([]);
  });

  it('applies again after the reversal, without duplicating anyone', async () => {
    await runMigrations(url);
    await expectMigrated(true);
    // The contact a person added survived the round trip once (no tags any more: the old schema had none).
    const faisal = await q<{ email: string }>(`select email from contacts where name = 'Faisal Otaibi'`);
    expect(faisal).toEqual([{ email: 'faisal@najd.example' }]);
  });
});
