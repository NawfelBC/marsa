import 'server-only';
import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import {
  busiestDay,
  crewShares,
  replyAgainstBaseline,
  resultsPeriod,
  speedCallout,
  winRateBySpeed,
  type ResultsPeriodKind,
} from '@marsa/core/results';
import { untilReal } from '@marsa/core/metrics';
import { addDays, localDateString } from '@marsa/core/time';
import { metrics, trackingRepo, usersRepo, type TenantDb } from '@marsa/db';
import type { Rules } from '@marsa/core/rules';
import { clock } from '@/lib/server';

// Results (FEATURES-WOW §4): every figure a count or a measured time, each linked to its records.

export async function loadResults(
  scope: TenantDb,
  input: { kind: ResultsPeriodKind; now: Date; timeZone: string; rules: Rules; tenantCreatedAt: Date },
) {
  const { rules, timeZone: tz } = input;
  const measuredTo = rules.baseline.measuredTo;
  const goLive = measuredTo ? addDays(measuredTo, 1) : localDateString(input.tenantCreatedAt, tz);
  const p = resultsPeriod(input.kind, input.now, tz, goLive);
  const period = untilReal({ start: p.start, end: p.end }, clock.now());
  const [figures, requests, decided, catches, alerts, team] = await Promise.all([
    metrics.reportFigures(scope, period, {
      timeZone: tz,
      followUp: {
        afterBusinessDays: rules.sales.followUpAfterBusinessDays,
        calendar: {
          timeZone: tz,
          workingDays: rules.general.workingDays,
          publicHolidays: rules.general.publicHolidays,
        },
      },
    }),
    metrics.quoteRequestStats(scope, period),
    metrics.decidedQuotes(scope, period),
    metrics.moneyCatches(scope, period),
    trackingRepo.alertsBetween(scope, period),
    usersRepo.listUsers(scope),
  ]);
  const buckets = winRateBySpeed(decided);
  const overcharges = catches.filter((c) => c.kind === 'overcharge').reduce((s, c) => s + c.amountMinor, 0);
  const unbilled = catches.filter((c) => c.kind === 'unbilled').reduce((s, c) => s + c.amountMinor, 0);
  const owner = team.find((u) => u.role === 'owner' && u.isActive) ?? null;
  return {
    label: p.label,
    kind: input.kind,
    tasks: figures.tasks,
    // Every day of the week, zero when nothing happened (the query returns only days with tasks).
    perDay:
      input.kind === 'week'
        ? Array.from({ length: 7 }, (_, i) => {
            const date = addDays(localDateString(p.start, tz), i);
            return { date, tasks: figures.perDay.find((d) => d.date === date)?.tasks ?? 0 };
          })
        : figures.perDay,
    busiest: busiestDay(figures.perDay),
    shares: crewShares(
      figures.byCrew.map((c) => ({
        key: c.roleKey as CrewRoleKey,
        label: CREW[c.roleKey].title,
        tasks: c.tasks,
      })),
    ),
    overcharges,
    unbilled,
    reply: {
      medianSeconds: requests.medianFirstReplySeconds,
      requests: requests.requests,
      baseline: replyAgainstBaseline(
        requests.medianFirstReplySeconds,
        rules.baseline.metrics.medianFirstReplySeconds,
      ),
    },
    baselineRange:
      rules.baseline.measuredFrom && rules.baseline.measuredTo
        ? { from: rules.baseline.measuredFrom, to: rules.baseline.measuredTo }
        : null,
    buckets,
    decidedCount: decided.length,
    callout: speedCallout(buckets),
    catches: [...catches].sort((a, b) => b.amountMinor - a.amountMinor).slice(0, 5),
    freeTime: alerts.filter((a) => a.threshold >= 0),
    owner: owner ? { id: owner.id, name: owner.salutation ?? owner.name } : null,
    currency: rules.invoices.fx.base,
  };
}

export type ResultsData = Awaited<ReturnType<typeof loadResults>>;
