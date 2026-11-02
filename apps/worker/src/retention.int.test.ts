import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { FakeStorage } from '@marsa/integrations/adapters';
import { createLogger } from '@marsa/observability';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { retentionPurgeJob } from './jobs/retention';

// retention.purge also deletes companies whose scheduled deletion is 7 days old (B225), their stored files
// after the commit; a company scheduled more recently is left alone.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db = connect(url, { max: 2 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

async function company(scheduledDaysAgo: number) {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [tenant] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Purge ${suffix}`, slug: `purge-${suffix}`, refPrefix: 'PRG' })
    .returning({ id: schema.tenants.id });
  // Only the table owner can move the database's stamp (the app's role cannot): the days pass.
  await rawDb(db).transaction(async (tx) => {
    await tx.execute(sql`alter table tenants disable trigger tenants_deletion_guard`);
    await tx.execute(
      sql`update tenants set deletion_scheduled_at = now() - make_interval(days => ${scheduledDaysAgo}) where id = ${tenant!.id}`,
    );
    await tx.execute(sql`alter table tenants enable trigger tenants_deletion_guard`);
  });
  const key = `tenants/${tenant!.id}/imports/export.zip`;
  await rawDb(db).insert(schema.files).values({
    tenantId: tenant!.id,
    storageKey: key,
    filename: 'export.zip',
    mimeType: 'application/zip',
    sizeBytes: 3,
    sha256: newTraceId(),
    source: 'upload',
  });
  return { id: tenant!.id, key };
}

describe('retention.purge: companies due for deletion', () => {
  it('deletes a company scheduled 7 days ago with its files, and keeps one scheduled 6 days ago', async () => {
    const due = await company(7);
    const waiting = await company(6);
    const storage = new FakeStorage();
    for (const c of [due, waiting]) await storage.put(c.key, new Uint8Array([1, 2, 3]), 'application/zip');
    await retentionPurgeJob({
      system: () => asSystem(db),
      storage,
      clock: fixedClock(new Date()),
      log,
      maxDays: 90,
    })();
    const exists = async (id: string) =>
      (await rawDb(db).select().from(schema.tenants).where(eq(schema.tenants.id, id))).length === 1;
    expect(await exists(due.id)).toBe(false);
    expect(await storage.get(due.key)).toBeNull();
    expect(await exists(waiting.id)).toBe(true);
    expect(await storage.get(waiting.key)).not.toBeNull();
  });
});
