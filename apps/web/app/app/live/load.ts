import 'server-only';
import { CREW, CREW_ROLE_KEYS, SCHEDULED_ROLES, type CrewRoleKey } from '@marsa/core/crew';
import { briefScheduleWords, bucketCounts } from '@marsa/core/live';
import { localDay, periodSoFar, todayAcrossClocks } from '@marsa/core/metrics';
import { briefsRepo, liveRepo, metrics, tenantsRepo, usersRepo, type TenantDb } from '@marsa/db';
import type { Rules } from '@marsa/core/rules';
import { clock } from '@/lib/server';

// Live (FEATURES-WOW §1): each hired crew member's latest task with its steps as recorded, the day's
// counters, the last hour per 5 minutes and what finished; the stream then applies what happens next.

export async function loadLive(
  scope: TenantDb,
  input: { now: Date; timeZone: string; rules: Rules; period: 'today' | 'week' },
) {
  const { now, timeZone: tz, rules } = input;
  const realNow = clock.now();
  // B282: when the demo clock was last set, so "today" ahead of real time counts only what came since.
  const clockSetAt = await tenantsRepo.demoClockSetAt(scope);
  const period = todayAcrossClocks(
    input.period === 'week'
      ? periodSoFar('week', now, tz, rules.general.workdayStart)
      : periodSoFar('today', now, tz, rules.general.workdayStart),
    realNow,
    clockSetAt,
  );
  const day = todayAcrossClocks(localDay(now, tz), realNow, clockSetAt);
  const hourAgo = new Date(realNow.getTime() - 3_600_000);
  const [crewRows, tasks, actions, checked, quotes, byCrew, finished, times, afterEventId] =
    await Promise.all([
      tenantsRepo.listCrew(scope),
      metrics.tasksHandled(scope, period),
      metrics.actionCounts(scope, period),
      metrics.checkedStats(scope, input.period === 'week' ? period : day),
      metrics.quoteRequestStats(scope, input.period === 'week' ? period : day),
      metrics.tasksByCrew(scope, day),
      liveRepo.finishedSince(scope, hourAgo, 12),
      liveRepo.finishTimes(scope, hourAgo),
      liveRepo.lastEventId(scope),
    ]);
  const hired = crewRows
    .filter((c) => c.enabled && c.mode !== 'off')
    .map((c) => c.roleKey)
    .sort((a, b) => CREW_ROLE_KEYS.indexOf(a) - CREW_ROLE_KEYS.indexOf(b));
  const [latest, briefs, team] = await Promise.all([
    liveRepo.latestTasks(scope, hired),
    briefsRepo.recentBriefs(scope, 5),
    usersRepo.listUsers(scope),
  ]);
  // The Chief of Staff's lane says what it last sent and when the next brief is due.
  const sent = briefs.find((b) => b.sentAt);
  const to = sent ? team.find((u) => u.id === sent.recipientUserId) : null;
  const schedule = briefScheduleWords({
    brief: rules.brief,
    lastSent: sent?.sentAt ? { at: sent.sentAt, to: to?.salutation ?? to?.name ?? 'the owner' } : null,
    now,
    timeZone: tz,
  });
  const lastAny = [...latest.values()]
    .map((t) => t.finishedAt ?? t.startedAt)
    .sort()
    .at(-1);
  return {
    lanes: hired
      .filter((r) => !SCHEDULED_ROLES.includes(r))
      .map((roleKey: CrewRoleKey) => ({
        roleKey,
        name: CREW[roleKey].title,
        icon: CREW[roleKey].icon,
        tasksToday: byCrew.get(roleKey) ?? 0,
        task: latest.get(roleKey) ?? null,
      })),
    scheduled: hired
      .filter((r) => SCHEDULED_ROLES.includes(r))
      .map((roleKey) => ({
        roleKey,
        name: CREW[roleKey].title,
        task: latest.get(roleKey) ?? null,
        schedule: roleKey === 'chief_of_staff' ? schedule : null,
      })),
    counters: {
      tasks,
      emails: actions.get('message.processed') ?? 0,
      documents: checked.documents + checked.invoices,
      flaggedMinor: checked.moneyFlaggedMinor,
      medianReplySeconds: quotes.medianFirstReplySeconds,
    },
    finished: finished.map((f) => ({ ...f, finishedAt: f.finishedAt.toISOString() })),
    lastHour: bucketCounts(times, realNow, 5, 12),
    hourStart: hourAgo.toISOString(),
    lastTaskAt: lastAny ?? null,
    afterEventId,
    workdayStart: rules.general.workdayStart,
    currency: rules.invoices.fx.base,
  };
}

export type LiveData = Awaited<ReturnType<typeof loadLive>>;
