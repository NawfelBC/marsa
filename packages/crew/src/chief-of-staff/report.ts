import { callAi, type AiRuntime } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { beforeAfter, durationText, type BaselineValue } from '@marsa/core/reports';
import type { Rules } from '@marsa/core/rules';
import { addDays, isoWeek, zonedTime } from '@marsa/core/time';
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

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "Week 43 · 19 to 25 October" (ISO weeks, 09 §1.4); "October 2026". */
export function periodLabel(kind: 'week' | 'month', start: string): string {
  if (kind === 'month') return `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}`;
  const end = addDays(start, 6);
  const day = (d: string) => Number(d.slice(8, 10));
  const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1]!;
  const span =
    month(start) === month(end)
      ? `${day(start)} to ${day(end)} ${month(end)}`
      : `${day(start)} ${month(start)} to ${day(end)} ${month(end)}`;
  return `Week ${isoWeek(start).week} · ${span}`;
}

/** The period after `start`: the next Monday, or the 1st of the next month. */
export function periodEnd(kind: 'week' | 'month', start: string): string {
  if (kind === 'week') return addDays(start, 7);
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export async function composeReport(
  deps: ReportDeps,
  input: { kind: 'week' | 'month'; start: string; timeZone: string },
): Promise<{ reportId: string; narrative: boolean }> {
  const { scope, rules } = deps;
  const tz = input.timeZone;
  const end = periodEnd(input.kind, input.start);
  const period = { start: zonedTime(input.start, '00:00', tz), end: zonedTime(end, '00:00', tz) };
  const previousStart =
    input.kind === 'week'
      ? addDays(input.start, -7)
      : new Date(Date.UTC(Number(input.start.slice(0, 4)), Number(input.start.slice(5, 7)) - 2, 1))
          .toISOString()
          .slice(0, 10);
  const previous = { start: zonedTime(previousStart, '00:00', tz), end: period.start };
  const minutesPerTask = rules.timeSaved.minutesPerTask;
  const [figures, before] = await Promise.all([
    metrics.reportFigures(scope, period, { timeZone: tz, minutesPerTask }),
    metrics.reportFigures(scope, previous, { timeZone: tz, minutesPerTask }),
  ]);
  const base = rules.invoices.fx.base;
  const baseline = rules.baseline.metrics as Record<string, BaselineValue>;
  const table = beforeAfter(figures.measures, baseline);
  const label = periodLabel(input.kind, input.start);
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
    metrics: {
      ...figures,
      label,
      table,
      baselineFrom: rules.baseline.measuredFrom ?? null,
      baselineTo: rules.baseline.measuredTo ?? null,
    },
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
