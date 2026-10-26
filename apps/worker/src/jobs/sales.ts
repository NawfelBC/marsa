import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { localParts, localDateString, weekdayOf } from '@marsa/core/time';
import { draftFollowups, expireQuotes, handleQuoteReply, scanQuietCustomers } from '@marsa/crew';
import { crewSystemRepo, forTenant, systemContext, tenantsRepo, type Db, type SystemDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// The Sales Coordinator's queues (02 §3.8): `quotes.followup_scan` (hourly; acts on working days from
// 09:00 local, the approvals' keys keep one follow-up per step), `quotes.reply_received` (a customer's
// answer, from the Operations Coordinator) and `customers.dormant_scan` (hourly; drafts on Mondays, D8,
// one check-in per customer per 30 days).

export const FOLLOWUP_SCAN_JOB = 'quotes.followup_scan' satisfies JobName;
export const QUOTE_REPLY_JOB = 'quotes.reply_received' satisfies JobName;
export const DORMANT_SCAN_JOB = 'customers.dormant_scan' satisfies JobName;

export interface SalesJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
}

async function setup(deps: SalesJobDeps, tenantId: string, traceId: string) {
  const scope = forTenant(deps.db, systemContext(tenantId, traceId, 'sales_coordinator'));
  const [mode, rules, tenant, now] = await Promise.all([
    tenantsRepo.crewMode(scope, 'sales_coordinator'),
    tenantsRepo.getRules(scope),
    tenantsRepo.getTenant(scope),
    tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
  ]);
  return { scope, off: mode === 'off' || mode === null, rules, now, timeZone: tenant.timezone };
}

const ScanPayload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  /** "Run now" from the demo controls: no office-hours guard. */
  force: z.boolean().optional(),
});

export function followupScanJob(deps: SalesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ScanPayload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'sales_coordinator');
    await eachTenant(targets, deps.log, FOLLOWUP_SCAN_JOB, async (t) => {
      const s = await setup(deps, t.tenantId, data.traceId ?? system.traceId);
      if (s.off) return;
      const day = localDateString(s.now, s.timeZone);
      const working =
        s.rules.general.workingDays.includes(weekdayOf(day)) && !s.rules.general.publicHolidays.includes(day);
      if (!data.force && (!working || localParts(s.now, s.timeZone).hour < 9)) {
        // Expiry does not wait for office hours (a Friday's quote expires on Saturday).
        await expireQuotes({ scope: s.scope, now: s.now, timeZone: s.timeZone });
        return;
      }
      const outcome = await draftFollowups({
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
      });
      if (outcome.drafted || outcome.expired.length)
        deps.log.info({ event: 'followups.scanned', tenantId: t.tenantId, ...outcome });
    });
  };
}

const ReplyPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), messageId: z.uuid() });

export function quoteReplyJob(deps: SalesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ReplyPayload.parse(job.data);
    const s = await setup(deps, data.tenantId, data.traceId);
    if (s.off) return;
    const outcome = await handleQuoteReply(
      {
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
      },
      { messageId: data.messageId },
    );
    deps.log.info({ event: 'quote.reply_read', messageId: data.messageId, ...outcome });
  };
}

export function dormantScanJob(deps: SalesJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = ScanPayload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'sales_coordinator');
    await eachTenant(targets, deps.log, DORMANT_SCAN_JOB, async (t) => {
      const s = await setup(deps, t.tenantId, data.traceId ?? system.traceId);
      if (s.off) return;
      // Ready on Monday morning (D8): from 05:00 local, so drafts wait when people start.
      const monday =
        weekdayOf(localDateString(s.now, s.timeZone)) === 'mon' && localParts(s.now, s.timeZone).hour >= 5;
      if (!data.force && !monday) return;
      const outcome = await scanQuietCustomers({
        scope: s.scope,
        ai: deps.ai,
        notifier: deps.notifier,
        rules: s.rules,
        now: s.now,
        timeZone: s.timeZone,
        jobId: job.id,
        log: deps.log,
      });
      if (outcome.suggested)
        deps.log.info({ event: 'customers.dormant_scanned', tenantId: t.tenantId, ...outcome });
    });
  };
}
