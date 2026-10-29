import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { crewEvents, messages, tenants } from '../schema';

// Retention (06 §15, 07 §3.2): AI call inputs and outputs, and raw emails, are kept only as long as the
// tenant's settings say (Settings › Data and security). The metadata stays for statistics; pinned AI
// calls (golden-set cases, traces under investigation) are never purged. Nightly, every tenant.

/** Clears AI call inputs and outputs older than the tenant's days (never longer than `maxDays`). */
export async function purgeAiCallInputs(
  system: SystemDb,
  input: { now: Date; maxDays: number },
): Promise<number> {
  // cross-tenant: the nightly retention job covers every tenant, each on its own setting.
  const result = await unwrap(system).execute(sql`
    update ai_calls a set input = null, output_raw = null
    where a.pinned = false
      and (a.input is not null or a.output_raw is not null)
      and a.created_at < ${input.now.toISOString()}::timestamptz - make_interval(days => least(
        ${input.maxDays}::int,
        coalesce((select (t.settings -> 'dataRetention' ->> 'aiCallInputsDays')::int from tenants t where t.id = a.tenant_id), ${input.maxDays}::int)
      ))`);
  return result.rowCount ?? 0;
}

/** Raw emails (the provider's original message) past the tenant's `rawEmailDays`, a batch at a time. */
export async function expiredRawEmails(system: SystemDb, input: { now: Date; limit: number }) {
  // cross-tenant: the nightly retention job covers every tenant, each on its own setting.
  return unwrap(system)
    .select({ id: messages.id, tenantId: messages.tenantId, rawStorageKey: messages.rawStorageKey })
    .from(messages)
    .innerJoin(tenants, eq(tenants.id, messages.tenantId))
    .where(
      and(
        isNotNull(messages.rawStorageKey),
        sql`${messages.createdAt} < ${input.now.toISOString()}::timestamptz - make_interval(days => coalesce((${tenants.settings} -> 'dataRetention' ->> 'rawEmailDays')::int, 730))`,
      ),
    )
    .limit(input.limit);
}

/** The raw emails whose stored file was deleted lose their key. */
export async function forgetRawEmails(system: SystemDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  // cross-tenant: rows the nightly job just found, by id.
  await unwrap(system).update(messages).set({ rawStorageKey: null }).where(inArray(messages.id, ids));
}

/** The live stream keeps two days (FEATURES-WOW §0.1); the traces stay in task_steps. */
export async function purgeCrewEvents(system: SystemDb, input: { now: Date }): Promise<number> {
  // cross-tenant: nightly retention over every tenant's stream rows.
  const rows = await unwrap(system)
    .delete(crewEvents)
    .where(sql`${crewEvents.createdAt} < ${input.now.toISOString()}::timestamptz - interval '2 days'`)
    .returning({ id: crewEvents.id });
  return rows.length;
}
