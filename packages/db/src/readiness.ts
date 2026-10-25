import { sql } from 'drizzle-orm';
import journal from '../migrations/meta/_journal.json' with { type: 'json' };
import { unwrap, type SystemDb } from './scope';

// Readiness (07 §6): the database answers within a second, every migration this build ships is
// applied, and the queue schema exists.

export interface ReadinessCheck {
  ok: boolean;
  detail?: string;
}

/** The newest migration this build expects (drizzle records the journal's `when` as created_at). */
export const EXPECTED_MIGRATION = journal.entries.reduce(
  (latest, e) => (e.when > latest.when ? e : latest),
  journal.entries[0]!,
);

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function databaseReadiness(
  system: SystemDb,
  timeoutMs = 1000,
): Promise<{ database: ReadinessCheck; migrations: ReadinessCheck; queue: ReadinessCheck }> {
  const db = unwrap(system);
  try {
    await withTimeout(db.execute(sql`select 1`), timeoutMs);
  } catch {
    // A fixed message: the endpoint is public, and driver errors name hosts and users.
    const failed = { ok: false, detail: 'database unreachable or too slow' };
    return {
      database: failed,
      migrations: { ok: false, detail: 'database unreachable' },
      queue: { ok: false, detail: 'database unreachable' },
    };
  }
  const [migrations, queue] = await Promise.all([
    db
      .execute<{ latest: string | null }>(
        sql`select max(created_at)::text as latest from drizzle.__drizzle_migrations`,
      )
      .then((r): ReadinessCheck => {
        const latest = Number(r.rows[0]?.latest ?? 0);
        return latest >= EXPECTED_MIGRATION.when
          ? { ok: true, detail: EXPECTED_MIGRATION.tag }
          : { ok: false, detail: `expected ${EXPECTED_MIGRATION.tag}; run pnpm db:migrate` };
      })
      .catch((): ReadinessCheck => ({ ok: false, detail: 'no migrations applied; run pnpm db:migrate' })),
    db
      .execute<{ exists: boolean }>(sql`select to_regclass('pgboss.job') is not null as exists`)
      .then((r): ReadinessCheck =>
        r.rows[0]?.exists
          ? { ok: true }
          : { ok: false, detail: 'queue schema missing; start the worker once' },
      ),
  ]);
  return { database: { ok: true }, migrations, queue };
}
