import { callAi, type AiRuntime } from '@marsa/ai';
import { CREW } from '@marsa/core/crew';
import { formatMoney, formatNumber } from '@marsa/core/format';
import { durationText, periodLabel, periodSlug, reportMetrics, reportPeriods } from '@marsa/core/reports';
import type { Rules } from '@marsa/core/rules';
import { addDays } from '@marsa/core/time';
import { metrics, reportsRepo, usersRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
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
  const options = {
    timeZone: tz,
    followUp: {
      afterBusinessDays: rules.sales.followUpAfterBusinessDays,
      calendar: {
        timeZone: tz,
        workingDays: rules.general.workingDays,
        publicHolidays: rules.general.publicHolidays,
      },
    },
  };
  const [figures, before] = await Promise.all([
    metrics.reportFigures(scope, period, options),
    metrics.reportFigures(scope, previous, options),
  ]);
  const base = rules.invoices.fx.base;
  const record = reportMetrics(figures, rules.baseline, input.kind, input.start);
  const { table, label } = record;
  const formatted = {
    'tasks handled': formatNumber(figures.tasks),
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

/**
 * Sends a report to the brief's recipients (02 §3.5): a short summary with the link, in each language the
 * owner chose (`brief.weeklyReportLanguages`), through internalNotify on the brief's channel. `key` makes a
 * repeat (a retry, a double click) reach the same message.
 */
export async function sendReportToOwner(
  deps: { scope: TenantDb; notifier: Notifier; rules: Rules; appUrl: string; currency: string },
  input: { report: reportsRepo.Report; key: string },
): Promise<{ ok: true; sentTo: string[] } | { ok: false; error: string }> {
  const { scope, rules, report } = { ...deps, report: input.report };
  const team = await usersRepo.listUsers(scope);
  const recipients = (
    rules.brief.recipients.length
      ? team.filter((u) => rules.brief.recipients.includes(u.id))
      : team.filter((u) => u.role === 'owner')
  ).filter((u) => u.isActive);
  if (recipients.length === 0) return { ok: false, error: 'There is no owner to send it to.' };
  const m = report.metrics as {
    label?: string;
    tasks?: number;
    errorsCaughtMinor?: number;
  };
  const label = m.label ?? periodLabel(report.periodKind, report.periodStart);
  const tasks = formatNumber(m.tasks ?? 0);
  const caught = formatMoney(m.errorsCaughtMinor ?? 0, deps.currency);
  const narrative = report.narrative as Record<'en' | 'ar', { headline?: string }> | null;
  // The report's own page: Results shows the period so far, not the week or month this report is about.
  const path = `/app/reports/${periodSlug(report.periodKind, report.periodStart)}`;
  const link = `${deps.appUrl.replace(/\/$/, '')}${path}`;
  for (const language of rules.brief.weeklyReportLanguages) {
    const headline = narrative?.[language]?.headline ?? null;
    const title = language === 'ar' ? `نتائج ${label}` : `Results · ${label}`;
    const summary =
      language === 'ar'
        ? `${tasks} مهمة · ${caught} أخطاء اكتُشفت قبل الدفع`
        : `${tasks} tasks · ${caught} in errors caught before payment`;
    const paragraphs = [summary, headline].filter((p): p is string => Boolean(p));
    const text = [language === 'ar' ? title : label, ...paragraphs, link].join('\n');
    await deps.notifier.notify({
      tenantId: scope.tenantId,
      recipients: recipients.map((u) => ({ userId: u.id })),
      channels: rules.brief.channel === 'whatsapp' ? ['whatsapp'] : ['email'],
      kind: 'system',
      title: `Results · ${label}`,
      body: text,
      link: path,
      // The email has its own layout: one paragraph per line, and the button instead of the bare link.
      email: {
        subject: title,
        heading: title,
        paragraphs,
        action: { label: language === 'ar' ? 'فتح التقرير' : 'Open the report', url: path },
      },
      whatsapp: { text, key: `${input.key}:${language}` },
      traceId: scope.ctx.traceId,
    });
  }
  return { ok: true, sentTo: recipients.map((u) => u.salutation ?? u.name) };
}
