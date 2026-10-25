import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { clockTime, weekStartDate } from '@marsa/core/metrics';
import { addDays, localDateString, weekdayOf, zonedTime } from '@marsa/core/time';
import type { Rules } from '@marsa/core/rules';
import { composeReport, sendReportToOwner } from '@marsa/crew';
import {
  crewSystemRepo,
  forTenant,
  metrics,
  reportsRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type SystemDb,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';
import { eachTenant } from './each-tenant';

// reports.compose (02 §2.12, §3.5): every hour, for each tenant whose Chief of Staff works, the weekly
// report of the last full ISO week on the report day from 06:00 local, the monthly report on the 1st,
// and yesterday's metric snapshot (metrics.rollup). Each is written once; a payload naming a period
// (the Reports page's "Write it now") composes that period at once.

export const REPORTS_JOB = 'reports.compose' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().nullish(),
  traceId: z.string().optional(),
  kind: z.enum(['week', 'month']).optional(),
  start: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export interface ReportsJobDeps {
  db: Db;
  system: () => SystemDb;
  ai: AiRuntime;
  clock: Clock;
  log: Logger;
  appNow?: string | undefined;
  /** With both, a scheduled report also goes to the owner (02 §3.5). */
  notifier?: Notifier;
  appUrl?: string;
}

export function reportsJob(deps: ReportsJobDeps) {
  /** The weekly results reach the owner on WhatsApp (or email) once, keyed by the report. */
  const sendScheduled = async (
    scope: TenantDb,
    rules: Rules,
    currency: string,
    period: { kind: 'week' | 'month'; start: string },
  ) => {
    if (!deps.notifier || !deps.appUrl) return;
    const report = await reportsRepo.getReport(scope, { periodKind: period.kind, periodStart: period.start });
    if (!report) return;
    const sent = await sendReportToOwner(
      { scope, notifier: deps.notifier, rules, appUrl: deps.appUrl, currency },
      { report, key: `report:${report.id}` },
    );
    if (!sent.ok) deps.log.warn({ event: 'reports.not_sent', reason: sent.error });
  };
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'chief_of_staff');
    await eachTenant(targets, deps.log, 'reports.compose', async (t) => {
      const scope = forTenant(
        deps.db,
        systemContext(t.tenantId, data.traceId ?? system.traceId, 'chief_of_staff'),
      );
      const [rules, tenant, now] = await Promise.all([
        tenantsRepo.getRules(scope),
        tenantsRepo.getTenant(scope),
        tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow),
      ]);
      const tz = tenant.timezone;
      const crewDeps = { scope, ai: deps.ai, rules, now, jobId: job.id, log: deps.log };
      if (data.kind && data.start) {
        await composeReport(crewDeps, { kind: data.kind, start: data.start, timeZone: tz });
        return;
      }
      const today = localDateString(now, tz);
      const morning = clockTime(now, tz) >= '06:00';
      // From the report day on, until the week is over: a day the worker missed is caught up.
      const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      const dueThisWeek =
        WEEK.indexOf(weekdayOf(today)) > WEEK.indexOf(rules.brief.weeklyReportDay) ||
        (morning && weekdayOf(today) === rules.brief.weeklyReportDay);
      if (dueThisWeek) {
        const start = addDays(weekStartDate(today), -7);
        if (!(await reportsRepo.getReport(scope, { periodKind: 'week', periodStart: start }))) {
          await composeReport(crewDeps, { kind: 'week', start, timeZone: tz });
          await sendScheduled(scope, rules, tenant.currency, { kind: 'week', start });
        }
      }
      // The 1st from 06:00, caught up during the first week of the month.
      const dayOfMonth = Number(today.slice(8, 10));
      if ((morning || dayOfMonth > 1) && dayOfMonth <= 7) {
        const start = `${addDays(today, -1).slice(0, 8)}01`;
        if (!(await reportsRepo.getReport(scope, { periodKind: 'month', periodStart: start }))) {
          await composeReport(crewDeps, { kind: 'month', start, timeZone: tz });
          await sendScheduled(scope, rules, tenant.currency, { kind: 'month', start });
        }
      }
      // metrics.rollup: yesterday's figures, kept for history.
      const yesterday = addDays(today, -1);
      if (!(await reportsRepo.snapshotOn(scope, yesterday))) {
        const day = { start: zonedTime(yesterday, '00:00', tz), end: zonedTime(today, '00:00', tz) };
        const [tasks, checked, quotes] = await Promise.all([
          metrics.tasksHandled(scope, day),
          metrics.checkedStats(scope, day),
          metrics.quoteRequestStats(scope, day),
        ]);
        await reportsRepo.saveSnapshot(scope, {
          date: yesterday,
          metrics: {
            tasks,
            documents: checked.documents,
            invoices: checked.invoices,
            mismatches: checked.mismatches,
            moneyFlaggedMinor: checked.moneyFlaggedMinor,
            quoteRequests: quotes.requests,
            medianFirstReplySeconds: quotes.medianFirstReplySeconds ?? -1,
          },
        });
      }
    });
  };
}
