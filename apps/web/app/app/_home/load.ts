import 'server-only';
import { CREW, CREW_ROLE_KEYS, SCHEDULED_ROLES, type CrewRoleKey } from '@marsa/core/crew';
import { decisionSplit, moneyProtected, onTrack } from '@marsa/core/home';
import type { LaneTask } from '@marsa/core/live';
import { localDay, periodSoFar, untilReal, type PeriodKind } from '@marsa/core/metrics';
import { needsAttention } from '@marsa/core/shipments';
import { addDays, localDateString, zonedTime } from '@marsa/core/time';
import { liveRepo, metrics, shipmentViewsRepo, tenantsRepo, trackingRepo } from '@marsa/db';
import { freeTimeEnds } from '@marsa/core/tracking';
import { clock } from '@/lib/server';
import type { ShellData } from '../_shell/data';

// Everything Home shows (FEATURES-WOW §7), read once on the server; the live stream then applies what
// happened after `afterEventId`. Every figure here is a count or a sum of rows; nothing is estimated.

export interface HomeShipmentDot {
  id: string;
  ref: string;
  /** Lit in its status colour when it needs attention; `arriving` dots are a shade darker. */
  tone: 'crit' | 'warn' | 'info' | 'accent' | null;
  arriving: boolean;
  route: string;
  issue: string;
  who: string;
}

export interface CrewCard {
  roleKey: CrewRoleKey;
  name: string;
  initials: string;
  /** Approvals of this crew member waiting for the person looking (the "Needs you" state). */
  need: number;
  needLine: string | null;
  needHref: string | null;
  task: LaneTask | null;
  scheduled: boolean;
}

export async function loadHome(shell: ShellData, period: PeriodKind) {
  const { scope, tenant, rules, pending, now, user } = shell;
  const tz = tenant.timezone;
  const realNow = clock.now();
  const day = untilReal(localDay(now, tz), realNow);
  const outputPeriod = untilReal(periodSoFar(period, now, tz, rules.general.workdayStart), realNow);
  // D11: only "tasks since 07:00" starts at the workday; "today" figures count from local midnight.
  const statsPeriod = period === 'today' ? day : outputPeriod;
  const today = localDateString(now, tz);
  // The sparkline's 30 days, and the whole calendar month for "this month" (31-day months reach further).
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const since30 = zonedTime(
    addDays(today, -29) < firstOfMonth ? addDays(today, -29) : firstOfMonth,
    '00:00',
    tz,
  );
  const [
    rows,
    counts,
    catches,
    alerts,
    quotes,
    edits,
    checked,
    tasksToday,
    crewRows,
    finished,
    afterEventId,
  ] = await Promise.all([
    shipmentViewsRepo.allRows(scope, { now, timeZone: tz }),
    shipmentViewsRepo.viewCounts(scope, { now, timeZone: tz }),
    metrics.moneyCatches(scope, { start: since30, end: realNow }),
    trackingRepo.alertsBetween(scope, day),
    metrics.quoteRequestStats(scope, statsPeriod),
    metrics.approvedWithoutEdits(scope, statsPeriod),
    metrics.checkedStats(scope, statsPeriod),
    metrics.tasksHandled(
      scope,
      untilReal(periodSoFar('today', now, tz, rules.general.workdayStart), realNow),
    ),
    tenantsRepo.listCrew(scope),
    liveRepo.finishedSince(scope, day.start, 5),
    liveRepo.lastEventId(scope),
  ]);

  const track = onTrack(rows.map((r) => ({ needsAttention: needsAttention(r.state) })));
  const week = new Set(
    (
      await shipmentViewsRepo.listRows(scope, {
        filter: { week: 'arriving' },
        page: 1,
        pageSize: 1000,
        now,
        timeZone: tz,
      })
    ).rows.map((r) => r.id),
  );
  // Ordered by reference: problem dots fall where they fall, not clustered at the start.
  const dots: HomeShipmentDot[] = [...rows]
    .sort((a, b) => a.ref.localeCompare(b.ref))
    .map((r) => ({
      id: r.id,
      ref: r.ref,
      tone: needsAttention(r.state)
        ? r.state.tone === 'ok' || r.state.tone === 'muted'
          ? 'warn'
          : r.state.tone
        : null,
      arriving: week.has(r.id),
      route: [r.originName, r.destinationName].filter(Boolean).join(' → '),
      issue: r.keyDate.phrase ? `${r.state.needs} · ${r.keyDate.phrase.toLowerCase()}` : r.state.needs,
      who: CREW[r.state.handledBy].title,
    }));

  const hired = crewRows
    .filter((c) => c.enabled && c.mode !== 'off')
    .map((c) => c.roleKey)
    .sort((a, b) => CREW_ROLE_KEYS.indexOf(a) - CREW_ROLE_KEYS.indexOf(b));
  const tasks = await liveRepo.latestTasks(scope, hired);
  const cards: CrewCard[] = hired.map((roleKey) => {
    const mine = pending.filter((p) => p.crewRoleKey === roleKey);
    const first = mine[0];
    return {
      roleKey,
      name: CREW[roleKey].title,
      initials: CREW[roleKey].title
        .split(' ')
        .filter((w) => w[0] && w[0] === w[0].toUpperCase())
        .map((w) => w[0])
        .join('')
        .slice(0, 2),
      need: mine.length,
      needLine: first
        ? mine.length > 1
          ? `${first.title} · and ${mine.length - 1} more`
          : first.title
        : null,
      needHref: first ? `/app/approvals/${first.id}` : null,
      task: tasks.get(roleKey) ?? null,
      scheduled: SCHEDULED_ROLES.includes(roleKey),
    };
  });
  // Needs-you first, then working, then the rest (§7).
  cards.sort(
    (a, b) =>
      Number(b.need > 0) - Number(a.need > 0) ||
      Number(b.task?.status === 'working') - Number(a.task?.status === 'working'),
  );

  // Coming up: free-time warnings first, then the nearest arrivals and sailings of the next week.
  const horizon = now.getTime() + 7 * 86_400_000;
  const coming = [
    ...rows
      .filter((r) => r.freeTime && r.freeTime.tone !== 'muted')
      .map((r) => ({
        key: `ft-${r.id}`,
        tone: r.freeTime!.tone === 'crit' ? ('crit' as const) : ('warn' as const),
        text: `${r.freeTime!.container ?? r.ref} free time ends`,
        container: r.freeTime!.container ?? null,
        when:
          r.freeTime!.daysLeft !== undefined && r.freeTime!.daysLeft !== null
            ? freeTimeEnds(r.freeTime!.daysLeft)
            : r.freeTime!.label,
        href: `/app/shipments/${r.ref}`,
        urgent: true,
        at: 0,
      })),
    ...rows
      .filter(
        (r) => r.keyDate.at && r.keyDate.at.getTime() >= now.getTime() && r.keyDate.at.getTime() < horizon,
      )
      .filter((r) => r.keyDate.kind === 'eta' || r.keyDate.kind === 'etd')
      .map((r) => ({
        key: `kd-${r.id}`,
        tone: needsAttention(r.state) ? ('crit' as const) : ('info' as const),
        text: `${r.ref} ${r.keyDate.kind === 'eta' ? 'arrives' : r.mode.startsWith('sea') ? 'sails to' : 'leaves for'} ${r.keyDate.kind === 'eta' ? (r.destinationName ?? '') : (r.destinationName ?? '')}`.trim(),
        when: new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', timeZone: tz })
          .format(r.keyDate.at!)
          .replace(',', ''),
        href: `/app/shipments/${r.ref}`,
        urgent: needsAttention(r.state),
        at: r.keyDate.at!.getTime(),
      }))
      .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at - b.at),
  ].slice(0, 4);

  // B108: waiting chases read as one row, sent together where the queue's bulk approval would take them.
  const controller = crewRows.find((c) => c.roleKey === 'shipment_controller');
  const canSendAllChases =
    rules.approvals.bulkApproveKinds.includes('send_chase') &&
    controller?.mode === 'normal' &&
    !user.operator;
  return {
    canSendAllChases,
    decisions: decisionSplit(pending, now),
    track: { ...track, arriving: counts.arriving, dots },
    money: moneyProtected(catches, now, tz),
    freeTimeWarnings: alerts.filter((a) => a.threshold >= 0).length,
    stats: {
      requests: quotes.requests,
      medianReplySeconds: quotes.medianFirstReplySeconds,
      approvedWithoutEditsPercent: edits.percent,
      documentsChecked: checked.documents + checked.invoices,
    },
    tasksToday,
    cards,
    finished,
    coming,
    afterEventId,
    ownerLayout: user.role === 'owner',
    currency: rules.invoices.fx.base,
  };
}

export type HomeData = Awaited<ReturnType<typeof loadHome>>;
