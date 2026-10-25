import type { AiRuntime } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import { clockTime, weekStartDate } from '@marsa/core/metrics';
import { addDays, localDateString, weekdayOf, zonedTime } from '@marsa/core/time';
import { composeReport } from '@marsa/crew';
import {
  crewSystemRepo,
  forTenant,
  metrics,
  reportsRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type SystemDb,
} from '@marsa/db';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// reports.compose (02 §2.12, §3.5): every hour, for each tenant whose Chief of Staff works, the weekly
// report of the last full ISO week on the report day from 06:00 local, the monthly report on the 1st,
// and yesterday's metric snapshot (metrics.rollup). Each is written once; a payload naming a period
// (the Reports page's "Write it now") composes that period at once.

export const REPORTS_JOB = 'reports.compose' satisfies JobName;

const Payload = z.object({
  tenantId: z.uuid().optional(),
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
}

export function reportsJob(deps: ReportsJobDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const system = deps.system();
    const targets = data.tenantId
      ? [{ tenantId: data.tenantId }]
      : await crewSystemRepo.crewTenants(system, 'chief_of_staff');
    for (const t of targets) {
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
        continue;
      }
      const today = localDateString(now, tz);
      const morning = clockTime(now, tz) >= '06:00';
      if (morning && weekdayOf(today) === rules.brief.weeklyReportDay) {
        const start = addDays(weekStartDate(today), -7);
        if (!(await reportsRepo.getReport(scope, { periodKind: 'week', periodStart: start }))) {
          await composeReport(crewDeps, { kind: 'week', start, timeZone: tz });
        }
      }
      if (morning && today.endsWith('-01')) {
        const start = `${addDays(today, -1).slice(0, 8)}01`;
        if (!(await reportsRepo.getReport(scope, { periodKind: 'month', periodStart: start }))) {
          await composeReport(crewDeps, { kind: 'month', start, timeZone: tz });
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
    }
  };
}
