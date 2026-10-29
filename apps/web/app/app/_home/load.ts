import 'server-only';
import { CREW, CREW_ROLE_KEYS, SCHEDULED_ROLES, type CrewRoleKey } from '@marsa/core/crew';
import { routeBadge, type RouteBadge } from '@marsa/core/geo';
import {
  attentionIssue,
  attentionTone,
  decisionSplit,
  moneyProtected,
  needYou,
  needYouText,
  onTrack,
} from '@marsa/core/home';
import type { LaneTask } from '@marsa/core/live';
import { localDay, periodSoFar, untilReal, type PeriodKind } from '@marsa/core/metrics';
import { modeLabel, needsAttention } from '@marsa/core/shipments';
import { localDateString, zonedTime } from '@marsa/core/time';
import { liveRepo, metrics, quotesRepo, shipmentViewsRepo, tenantsRepo, trackingRepo } from '@marsa/db';
import { freeTimeEnds } from '@marsa/core/tracking';
import { clock } from '@/lib/server';
import type { ShellData } from '../_shell/data';

// Everything Home shows (FEATURES-WOW §7), read once on the server; the live stream then applies what
// happened after `afterEventId`. Every figure here is a count or a sum of rows; nothing is estimated.

/** A shipment that needs attention, as its Home card draws it (FEATURES-WOW §7). */
export interface AttentionCard {
  id: string;
  ref: string;
  mode: string;
  origin: string;
  destination: string;
  tone: 'crit' | 'warn' | 'info';
  issue: string;
  who: string;
  route: RouteBadge;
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
  // "This month" is the calendar month to date.
  const monthStart = zonedTime(`${localDateString(now, tz).slice(0, 7)}-01`, '00:00', tz);
  const [
    rows,
    counts,
    catches,
    attentionPage,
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
    metrics.moneyCatches(scope, { start: monthStart, end: realNow }),
    // The Needs attention tab's own list and order: Home's cards are its first four.
    shipmentViewsRepo.listRows(scope, { filter: { attention: true }, pageSize: 4, now, timeZone: tz }),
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
  const split = needYou(rows.map((r) => r.state));
  const attention = await attentionCards(scope, attentionPage.rows, pending, now, tz);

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
    track: { ...track, arriving: counts.arriving },
    needYou: { ...split, text: needYouText(split) },
    attention,
    money: moneyProtected(catches, now, tz, 1),
    stats: {
      answered: quotes.answered,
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

/** The attention cards: the tab's first rows with their route line and the decision each waits for. */
async function attentionCards(
  scope: ShellData['scope'],
  rows: shipmentViewsRepo.ShipmentRow[],
  pending: ShellData['pending'],
  now: Date,
  tz: string,
): Promise<AttentionCard[]> {
  const ids = rows.map((r) => r.id);
  const quoteIds = pending
    .filter((p) => p.kind === 'send_quote' && p.shipmentId && ids.includes(p.shipmentId))
    .map((p) => String((p.payload as { quoteId?: unknown }).quoteId ?? ''))
    .filter(Boolean);
  const [places, milestones, numbers] = await Promise.all([
    trackingRepo.mapShipments(scope, ids),
    trackingRepo.milestonesFor(scope, ids),
    quotesRepo.quoteNumbers(scope, quoteIds),
  ]);
  const placeOf = new Map(places.map((p) => [p.id, p]));
  return rows.map((r) => {
    const p = placeOf.get(r.id);
    // Named only when the quote is the approval the shipment's state is about (a chase may come first).
    const quote =
      r.state.urgency === 3 && r.state.short === 'Quote'
        ? pending.find((a) => a.kind === 'send_quote' && a.shipmentId === r.id)
        : undefined;
    const quoteId = quote ? String((quote.payload as { quoteId?: unknown }).quoteId ?? '') : '';
    return {
      id: r.id,
      ref: r.ref,
      mode: modeLabel(r.mode, r.containers, r.packageType, 'compact'),
      origin: r.originName ?? '—',
      destination: r.destinationName ?? '—',
      tone: attentionTone(r.state),
      issue: attentionIssue(r.state, quote ? { quoteNumber: numbers.get(quoteId) ?? null } : null),
      who: CREW[r.state.handledBy].title,
      route: routeBadge({
        mode: r.mode,
        stage: r.stage,
        milestones: milestones.get(r.id) ?? [],
        readyAt: p?.readyAt ?? null,
        etd: p?.etd ?? null,
        eta: p?.eta ?? null,
        atd: p?.atd ?? null,
        ata: p?.ata ?? null,
        originName: r.originName,
        destinationName: r.destinationName,
        destinationCode: p?.destinationCode ?? null,
        currentLocation: p?.currentLocation ?? null,
        now,
        timeZone: tz,
      }),
    };
  });
}
