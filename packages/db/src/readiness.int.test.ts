import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../test/factories';
import { connect } from './client';
import { databaseReadiness, EXPECTED_MIGRATION } from './readiness';
import { asSystem } from './scope';

// Readiness (07 §6) against the migrated test database and an unreachable one.
const db = testDb();
afterAll(() => db.close());

describe('databaseReadiness', () => {
  it('reports the database up and the migrations current', async () => {
    const r = await databaseReadiness(asSystem(db));
    expect(r.database).toEqual({ ok: true });
    expect(r.migrations).toEqual({ ok: true, detail: EXPECTED_MIGRATION.tag });
    expect(typeof r.queue.ok).toBe('boolean');
  });

  it('fails every check quickly when the database is unreachable', async () => {
    const unreachable = connect('postgres://nobody@127.0.0.1:1/none', { max: 1 });
    const started = Date.now();
    const r = await databaseReadiness(asSystem(unreachable), 500);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.database.ok).toBe(false);
    expect(r.migrations.ok).toBe(false);
    await unreachable.close();
  });
});
