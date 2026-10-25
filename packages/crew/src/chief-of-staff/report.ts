import { callAi, type AiRuntime } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { durationText, reportMetrics, reportPeriods } from '@marsa/core/reports';
import type { Rules } from '@marsa/core/rules';
import { addDays } from '@marsa/core/time';
import { metrics, reportsRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Logger } from '@marsa/observability';

// The weekly and monthly results (02 §2.12, §3.5): figures from the shared metrics, the before-and-after
// table against the diagnostic baseline, and a short narrative written by the AI in English and Arabic
// from those figures only (D30, number guard). Composing a period again replaces its report.

export interface ReportDeps {
  scope: TenantDb;
  ai: AiRuntime;
  rules: Rules;
  now: Date;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export async function composeReport(
  deps: ReportDeps,
  input: { kind: 'week' | 'month'; start: string; timeZone: string },
): Promise<{ reportId: string; narrative: boolean }> {
  const { scope, rules } = deps;
  const tz = input.timeZone;
  const { period, previous, end } = reportPeriods(input.kind, input.start, tz);
  const minutesPerTask = rules.timeSaved.minutesPerTask;
  const [figures, before] = await Promise.all([
    metrics.reportFigures(scope, period, { timeZone: tz, minutesPerTask }),
    metrics.reportFigures(scope, previous, { timeZone: tz, minutesPerTask }),
  ]);
  const base = rules.invoices.fx.base;
  const record = reportMetrics(figures, rules.baseline, input.kind, input.start);
  const { table, label } = record;
  const formatted = {
    'tasks handled': formatNumber(figures.tasks),
    'staff time freed (estimated)': `~${formatNumber(figures.hoursFreed)} h`,
    'errors caught before payment': formatMoney(figures.errorsCaughtMinor, base),
    ...(figures.measures.medianFirstReplySeconds !== null
      ? { 'median first reply to a quote request': durationText(figures.measures.medianFirstReplySeconds) }
      : {}),
  };
  let narrative: Record<string, unknown> | null = null;
  let aiCallId: string | null = null;
  const written = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'chief_of_staff',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'report.write_narrative',
    input: {
      period: { kind: input.kind, label },
      metrics: formatted,
      previousMetrics: before.tasks > 0 ? { 'tasks handled': formatNumber(before.tasks) } : null,
      baseline: Object.fromEntries(
        table.filter((r) => r.before !== 'not measured').map((r) => [r.label.toLowerCase(), r.before]),
      ),
      perCrew: figures.byCrew
        .slice(0, 6)
        .map((c) => ({ crew: CREW[c.roleKey].title, tasks: formatNumber(c.tasks) })),
      notableItems: table.map((r) => `${r.label}: ${r.now}${r.change ? ` (${r.change})` : ''}`),
    },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  // Without the AI the figures still stand; the page shows them without a narrative.
  if (written.ok) {
    narrative = written.data as unknown as Record<string, unknown>;
    aiCallId = written.aiCallId;
  } else {
    deps.log?.warn({ event: 'report.narrative_failed', period: label, error: written.error.message });
  }
  const reportId = await reportsRepo.saveReport(scope, {
    periodKind: input.kind,
    periodStart: input.start,
    periodEnd: addDays(end, -1),
    metrics: { ...record },
    narrative,
    aiCallId,
  });
  await writeAudit(scope, {
    action: 'report.composed',
    summary: `Chief of Staff wrote the ${input.kind === 'week' ? 'weekly' : 'monthly'} results: ${label}`,
    subjectType: 'report',
    subjectId: reportId,
    feed: true,
  });
  return { reportId, narrative: narrative !== null };
}
