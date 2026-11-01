import type { AlertCondition, AlertSnapshot, StoredAlert } from '@marsa/core/ops/evaluate';
import { DEFAULT_MONTHLY_AI_BUDGET_USD, type OpsThresholds } from '@marsa/core/ops/alerts';
import { briefCron } from '@marsa/core/ops/health';
import { parseRules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { and, desc, eq, sql } from 'drizzle-orm';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { opsAlerts, tenants } from '../schema';

// Operator alerts (07 §5): the snapshot the ops.alerts_check job evaluates, and the alert state it keeps
// for deduplication and "resolved" messages. Cross-tenant by design (SystemDb), read by the console.

function briefScheduleOf(settings: unknown, timezone: string, now: Date) {
  const parsed = parseRules(settings);
  if (!parsed.ok) return null;
  const cron = briefCron(
    parsed.rules.brief,
    parsed.rules.general.publicHolidays,
    localDateString(now, timezone),
  );
  return cron ? { cron, timezone } : null;
}

export async function alertSnapshot(system: SystemDb, now: Date, t: OpsThresholds): Promise<AlertSnapshot> {
  const db = unwrap(system);
  const spikeSince = new Date(now.getTime() - t.alerts.failureSpike.windowMinutes * 60_000);
  const aiSince = new Date(now.getTime() - t.alerts.aiErrorRate.windowMinutes * 60_000);
  const webhookSince = new Date(now.getTime() - t.alerts.webhookSignatureFailures.windowMinutes * 60_000);
  const executeSince = new Date(now.getTime() - 60 * 60_000);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const run = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
    (await db.execute<T>(query)).rows;
  const [tenantRows, failed, trailing, boxes, syncs, ai, spend, webhooks, briefs, executes, conns] =
    await Promise.all([
      db
        .select({
          id: tenants.id,
          name: tenants.name,
          timezone: tenants.timezone,
          aiConfig: tenants.aiConfig,
        })
        .from(tenants),
      run<{ tenant_id: string; n: number }>(sql`
      select tenant_id, count(*)::int as n from job_events
      where status = 'failed' and created_at >= ${spikeSince} and tenant_id is not null group by tenant_id`),
      // For each tenant and job, how many of the latest finished runs failed before the last success.
      run<{ tenant_id: string; job_name: string; n: number }>(sql`
      select tenant_id, job_name, count(*)::int as n from (
        select tenant_id, job_name, status,
          sum(case when status = 'succeeded' then 1 else 0 end)
            over (partition by tenant_id, job_name order by created_at desc) as successes_after
        from job_events
        where status in ('succeeded', 'failed') and tenant_id is not null and created_at >= ${new Date(now.getTime() - 86_400_000)}
      ) runs where successes_after = 0 and status = 'failed' group by tenant_id, job_name`),
      // Only mailboxes mail.sync reads count: the demo tenant's demo_email mailboxes are never synced
      // live, so counting them raised "mail sync stalled" for the demo every 30 minutes.
      run<{ tenant_id: string; n: number }>(sql`
      select m.tenant_id, count(*)::int as n from mailboxes m join connections c on c.id = m.connection_id
      where m.is_active and c.kind in ('outlook', 'gmail') group by m.tenant_id`),
      run<{ tenant_id: string; at: Date | null }>(sql`
      select tenant_id, max(at) as at from (
        select tenant_id, max(created_at) as at from job_events
          where job_name = 'mail.sync' and status = 'succeeded' and tenant_id is not null group by tenant_id
        union all
        select tenant_id, max(last_sync_at) from connections where kind in ('outlook', 'gmail', 'demo_email') group by tenant_id
      ) s group by tenant_id`),
      run<{ tenant_id: string; calls: number; errors: number }>(sql`
      select tenant_id, count(*)::int as calls, count(*) filter (where error_kind is not null and error_kind <> 'budget_hold')::int as errors
      from ai_calls where created_at >= ${aiSince} and tenant_id is not null group by tenant_id`),
      run<{ tenant_id: string; usd: string }>(sql`
      select tenant_id, coalesce(sum(cost_usd), 0) as usd from ai_calls
      where created_at >= ${monthStart} and tenant_id is not null group by tenant_id`),
      run<{ tenant_id: string; n: number }>(sql`
      select tenant_id, count(*)::int as n from error_events
      where kind = 'webhook.signature' and created_at >= ${webhookSince} and tenant_id is not null group by tenant_id`),
      // The brief's schedule is the tenant's own settings (Settings › Owner's brief) while its Chief of Staff
      // works; the demo company is left out (its clock is shifted).
      run<{ tenant_id: string; timezone: string; settings: unknown; last_sent: Date | null }>(sql`
      select t.id as tenant_id, t.timezone, t.settings,
        -- A brief skipped for a quiet day was handled (the operator hears about that on its own).
        (select max(coalesce(sent_at, case when status = 'skipped' then created_at end)) from briefs b where b.tenant_id = t.id) as last_sent
      from tenants t join tenant_crew c on c.tenant_id = t.id and c.role_key = 'chief_of_staff'
      where c.enabled and c.mode <> 'off' and not t.is_demo`),
      // Approvals left failed after their last attempt (a non-retryable error ends them early too).
      run<{ tenant_id: string; n: number }>(sql`
      select tenant_id, count(*)::int as n from approvals
      where status = 'failed' and updated_at >= ${executeSince} group by tenant_id`),
      run<{ tenant_id: string; display_name: string }>(sql`
      select tenant_id, display_name from connections where status = 'error' order by display_name`),
    ]);
  const queue = await queueOldest(system);
  const one = <T extends { tenant_id: string }>(rows: T[], id: string) =>
    rows.find((r) => r.tenant_id === id);
  return {
    now,
    systemQueueOldestAt: queue.get(null) ?? null,
    tenants: tenantRows.map((tenant) => {
      const budget = tenant.aiConfig.monthlyBudgetUsd;
      const brief = one(briefs, tenant.id);
      const sync = one(syncs, tenant.id)?.at;
      return {
        id: tenant.id,
        name: tenant.name,
        failedJobsInWindow: one(failed, tenant.id)?.n ?? 0,
        trailingFailures: trailing
          .filter((r) => r.tenant_id === tenant.id)
          .map((r) => ({ jobName: r.job_name, count: r.n })),
        activeMailboxes: one(boxes, tenant.id)?.n ?? 0,
        lastMailSyncAt: sync ? new Date(sync) : null,
        mailTimeZone: tenant.timezone,
        ai: { calls: one(ai, tenant.id)?.calls ?? 0, errors: one(ai, tenant.id)?.errors ?? 0 },
        spendMonthUsd: Number(one(spend, tenant.id)?.usd ?? 0),
        budgetUsd: typeof budget === 'number' ? budget : DEFAULT_MONTHLY_AI_BUDGET_USD,
        webhookSignatureFailures: one(webhooks, tenant.id)?.n ?? 0,
        briefSchedule: brief ? briefScheduleOf(brief.settings, brief.timezone, now) : null,
        lastBriefSentAt: brief?.last_sent ? new Date(brief.last_sent) : null,
        executeFailures: one(executes, tenant.id)?.n ?? 0,
        connectionsInError: conns.filter((c) => c.tenant_id === tenant.id).map((c) => c.display_name),
        queueOldestAt: queue.get(tenant.id) ?? null,
      };
    }),
  };
}

async function queueOldest(system: SystemDb): Promise<Map<string | null, Date>> {
  const db = unwrap(system);
  const exists = await db.execute<{ exists: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as exists`,
  );
  if (!exists.rows[0]?.exists) return new Map();
  const result = await db.execute<{ tenant_id: string | null; oldest: Date }>(sql`
    select data->>'tenantId' as tenant_id, min(greatest(created_on, start_after)) as oldest from pgboss.job
    where state in ('created', 'retry') and start_after <= now() group by 1`);
  return new Map(result.rows.map((r) => [r.tenant_id, new Date(r.oldest)]));
}

export async function activeAlerts(system: SystemDb): Promise<StoredAlert[]> {
  return unwrap(system)
    .select({ key: opsAlerts.key, severity: opsAlerts.severity, lastNotifiedAt: opsAlerts.lastNotifiedAt })
    .from(opsAlerts)
    .where(eq(opsAlerts.active, true));
}

/** Records a condition as active (new, still holding, or re-opened); `notifiedAt` when a message went out. */
export async function saveFiring(
  system: SystemDb,
  c: AlertCondition,
  now: Date,
  notifiedAt: Date | null,
): Promise<void> {
  const values = {
    alertKey: c.alertKey,
    tenantId: c.tenantId,
    severity: c.severity,
    message: c.message,
    value: c.value,
    threshold: c.threshold,
    link: c.link,
    active: true,
    resolvedAt: null,
    updatedAt: now,
  };
  await unwrap(system)
    .insert(opsAlerts)
    .values({ key: c.key, ...values, firstFiredAt: now, lastNotifiedAt: notifiedAt })
    .onConflictDoUpdate({
      target: opsAlerts.key,
      set: {
        ...values,
        // A re-opened alert starts over; a still-active one keeps its first time.
        firstFiredAt: sql`case when ${opsAlerts.active} then ${opsAlerts.firstFiredAt} else ${now} end`,
        ...(notifiedAt ? { lastNotifiedAt: notifiedAt } : {}),
      },
    });
}

export async function markNotified(system: SystemDb, key: string, at: Date): Promise<void> {
  await unwrap(system).update(opsAlerts).set({ lastNotifiedAt: at }).where(eq(opsAlerts.key, key));
}

export async function resolveAlert(system: SystemDb, key: string, now: Date): Promise<void> {
  await unwrap(system)
    .update(opsAlerts)
    .set({ active: false, resolvedAt: now, updatedAt: now })
    .where(and(eq(opsAlerts.key, key), eq(opsAlerts.active, true)));
}

export async function getAlert(system: SystemDb, key: string) {
  const [row] = await unwrap(system).select().from(opsAlerts).where(eq(opsAlerts.key, key)).limit(1);
  return row ?? null;
}

/** Active alerts first, then the latest resolved ones, for the console. */
export async function listAlerts(
  op: OperatorDb | SystemDb,
  options: { tenantId?: string | null; limit?: number } = {},
) {
  return unwrap(op)
    .select({ alert: opsAlerts, tenantName: tenants.name })
    .from(opsAlerts)
    .leftJoin(tenants, eq(tenants.id, opsAlerts.tenantId))
    .where(options.tenantId ? eq(opsAlerts.tenantId, options.tenantId) : undefined)
    .orderBy(desc(opsAlerts.active), desc(opsAlerts.updatedAt))
    .limit(Math.min(options.limit ?? 20, 200));
}
