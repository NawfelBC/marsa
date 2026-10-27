import { anchorDate, at, type Anchor } from '@marsa/core/anchor';
import { briefPeriod, briefTemplate, renderBrief, type BriefDecision } from '@marsa/core/brief';
import type { ReportPeriodKind } from '@marsa/core/enums';
import { shortDate, weekdayName } from '@marsa/core/metrics';
import { reportMetrics, reportPeriods } from '@marsa/core/reports';
import type { Rules } from '@marsa/core/rules';
import { addDays, weekdayOf, zonedTime } from '@marsa/core/time';
import { newTraceId } from '@marsa/core/trace';
import { DEMO_NARRATIVES } from '@marsa/fixtures';
import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../client';
import * as metrics from '../metrics';
import * as s from '../schema';
import { systemContext, tenantScopeOn } from '../scope';

// The Chief of Staff's seeded history (09 §1.5, §2): the weekly results for the weeks the crew has worked
// (week 43 with its narrative), September's monthly results, and 30 days of morning briefs. Figures come
// from the same metric functions the live jobs use, over the rows the seed has just written, so the
// Reports page and the briefs agree with every other screen.

const MORNING_APPROVALS = ['Chase: commercial invoice missing', 'VAT check: tax number missing'];

/**
 * The seeded 07:30 brief's decisions (09 §1.5 "Owner brief"): what was waiting that morning. KCS-10318
 * arrives two days after the anchor, named from it, so a reset on any day says the right weekday.
 */
function morningDecisions(
  anchor: Anchor,
  timeZone: string,
): Array<{ title: string; approvalTitle: string; summary: string }> {
  const arrives = at(anchor, { days: 2, at: '06:00' });
  return [
    {
      title: `KCS-10318 invoice still missing, ship arrives ${weekdayName(arrives, timeZone)}`,
      approvalTitle: MORNING_APPROVALS[0]!,
      summary: `KCS-10318 · arrives ${shortDate(arrives, timeZone)}`,
    },
    {
      title: 'Desert Logistics invoice has no tax number',
      approvalTitle: MORNING_APPROVALS[1]!,
      summary: 'Desert Logistics · INV-5521',
    },
  ];
}

const NARRATIVES: Record<string, Record<string, unknown>> = {
  'week:2026-10-19': DEMO_NARRATIVES.week43,
};

export async function seedReporting(
  database: Database,
  input: {
    tenantId: string;
    anchor: Anchor;
    timeZone: string;
    currency: string;
    rules: Rules;
    owner: { id: string; salutation: string };
  },
): Promise<{ reports: number; briefs: number }> {
  const scope = tenantScopeOn(database, systemContext(input.tenantId, newTraceId(), 'chief_of_staff'));
  const { rules, timeZone: tz } = input;
  const today = input.anchor.date;

  // Reports: the last four full ISO weeks and the last full month, skipping periods without work.
  // The Monday of the last full ISO week.
  let monday = today;
  while (weekdayOf(monday) !== 'mon') monday = addDays(monday, -1);
  const lastMonday = addDays(monday, -7);
  const periods: Array<[ReportPeriodKind, string]> = [0, 1, 2, 3].map((i) => [
    'week',
    addDays(lastMonday, -7 * i),
  ]);
  const lastMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1))
    .toISOString()
    .slice(0, 10);
  periods.push(['month', lastMonth]);
  let reports = 0;
  for (const [kind, start] of periods) {
    const { period, end } = reportPeriods(kind, start, tz);
    const figures = await metrics.reportFigures(scope, period, {
      timeZone: tz,
      minutesPerTask: rules.timeSaved.minutesPerTask,
      followUp: {
        afterBusinessDays: rules.sales.followUpAfterBusinessDays,
        calendar: {
          timeZone: tz,
          workingDays: rules.general.workingDays,
          publicHolidays: rules.general.publicHolidays,
        },
      },
    });
    if (figures.tasks === 0) continue;
    // Composed at 06:00 on the report day (04-architecture §8), like the live job.
    const composedAt = zonedTime(end, '06:00', tz);
    await database.insert(s.reports).values({
      tenantId: scope.tenantId,
      periodKind: kind,
      periodStart: start,
      periodEnd: addDays(end, -1),
      metrics: { ...reportMetrics(figures, rules.baseline, kind, start) },
      narrative: NARRATIVES[`${kind}:${start}`] ?? null,
      createdAt: composedAt,
    });
    reports++;
  }

  // Briefs: every brief day of the last 30 at 07:30, each period starting where the previous one ended.
  const pending = await database
    .select({ id: s.approvals.id, title: s.approvals.title })
    .from(s.approvals)
    .where(
      and(
        eq(s.approvals.tenantId, scope.tenantId),
        eq(s.approvals.status, 'pending'),
        inArray(s.approvals.title, MORNING_APPROVALS),
      ),
    );
  let previousEnd: Date | null = null;
  let briefs = 0;
  for (let i = 30; i >= 0; i--) {
    const day = anchorDate(input.anchor, -i);
    if (!rules.brief.days.includes(weekdayOf(day))) continue;
    if (rules.general.publicHolidays.includes(day)) continue;
    const sentAt = at(input.anchor, { days: -i, at: rules.brief.time });
    const period = briefPeriod(previousEnd, sentAt, tz, rules.general.workingDays);
    const figures = await metrics.briefFigures(scope, period, rules.invoices.fx);
    const quiet = figures.shipmentsMoved + figures.quoteRequests + figures.checked + figures.delivered === 0;
    if (quiet) continue;
    const morning = day === today ? morningDecisions(input.anchor, tz) : [];
    const decisions: BriefDecision[] = morning.map((d) => ({
      facts: `${d.approvalTitle}: ${d.summary}`,
      title: d.title,
    }));
    const template = briefTemplate({
      salutation: input.owner.salutation,
      period,
      figures,
      decisions,
      currency: input.currency,
    });
    await database.insert(s.briefs).values({
      tenantId: scope.tenantId,
      forDate: day,
      periodStart: period.start,
      periodEnd: period.end,
      recipientUserId: input.owner.id,
      content: {
        template: template.template,
        params: template.params,
        figures,
        decisions: morning.map((d, n) => ({
          index: n + 1,
          approvalId: pending.find((a) => a.title === d.approvalTitle)?.id ?? null,
          title: d.title,
        })),
        periodLabel: period.label,
        channel: 'whatsapp',
      },
      textRendered: renderBrief(template),
      status: 'sent',
      sentAt,
      createdAt: sentAt,
    });
    previousEnd = period.end;
    briefs++;
  }
  return { reports, briefs };
}
