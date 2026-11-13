import 'server-only';
import type { CrewRoleKey } from '@marsa/core/crew';
import { routeBadge, type RouteGlyph } from '@marsa/core/geo';
import {
  comingUp,
  decideDoor,
  doorOrder,
  finishedLine,
  monthSpark,
  moneyProtected,
  onTrack,
  PHONE_SPARK_BOX,
  watchDoor,
} from '@marsa/core/home';
import { localDay, periodSoFar, todayAcrossClocks } from '@marsa/core/metrics';
import { needsAttention } from '@marsa/core/shipments';
import { localDateString, zonedTime } from '@marsa/core/time';
import { liveRepo, metrics, quotesRepo, shipmentViewsRepo, tenantsRepo, trackingRepo } from '@marsa/db';
import { clock } from '@/lib/server';
import type { ShellData } from '../_shell/data';

// Everything Home shows (FEATURES-WOW §7), read once on the server; the live stream then applies what
// happened after `afterEventId`. Every figure is a count or a sum of rows; nothing is estimated.

/** The most urgent shipment's route on the Watch door: the Needs attention tab's first row. */
export interface UrgentRoute {
  ref: string;
  origin: string;
  destination: string;
  glyph: RouteGlyph;
  /** 0 at the origin, 1 at the destination (the Map's position). */
  progress: number;
  /** The Map's words for the position ("Sailed 12 Oct · estimated position"). */
  title: string;
}

export interface FinishedItem {
  key: string;
  at: string;
  roleKey: CrewRoleKey;
  line: string;
  href: string | null;
}

export async function loadHome(shell: ShellData) {
  const { scope, tenant, rules, pending, now, user } = shell;
  const tz = tenant.timezone;
  const realNow = clock.now();
  // B282: when the demo clock was last set, so "today" ahead of real time counts only what came since.
  const clockSetAt = await tenantsRepo.demoClockSetAt(scope);
  const day = todayAcrossClocks(localDay(now, tz), realNow, clockSetAt);
  const monthStart = zonedTime(`${localDateString(now, tz).slice(0, 7)}-01`, '00:00', tz);
  const [rows, catches, tasksToday, finished, afterEventId] = await Promise.all([
    // In the Shipments list's own order, so the first that needs attention is the tab's first row.
    shipmentViewsRepo.allRows(scope, { now, timeZone: tz }),
    metrics.moneyCatches(scope, { start: monthStart, end: realNow }),
    metrics.tasksHandled(
      scope,
      todayAcrossClocks(periodSoFar('today', now, tz, rules.general.workdayStart), realNow, clockSetAt),
    ),
    liveRepo.finishedSince(scope, day.start, 4),
    liveRepo.lastEventId(scope),
  ]);

  const track = onTrack(rows.map((r) => r.state));
  const quoted = rows.filter((r) => r.keyDate.kind === 'ready').map((r) => r.id);
  const [urgent, quotes, lastTask] = await Promise.all([
    urgentRoute(
      scope,
      rows.find((r) => needsAttention(r.state)),
      now,
      tz,
    ),
    quotesRepo.latestQuoteByShipment(scope, quoted),
    finished[0] ? Promise.resolve(finished[0].finishedAt) : liveRepo.lastFinishedAt(scope),
  ]);
  const comingRows = rows.map((r) => {
    const q = quotes.get(r.id);
    return { ...r, quote: q ? { number: q.number, href: `/app/quotes/${q.id}` } : null };
  });
  const money = moneyProtected(catches, now, tz);

  return {
    order: doorOrder(user.role),
    decide: decideDoor(pending, now),
    watch: watchDoor(track),
    active: track.active,
    urgent,
    money: { today: money.today, month: money.month },
    /** The catches today's figure already holds: the stream never adds them twice. */
    counted: money.items.map((i) => i.source),
    spark: { desktop: monthSpark(money.daily), phone: monthSpark(money.daily, PHONE_SPARK_BOX) },
    coming: comingUp(comingRows, now, tz, { limit: 4 }),
    finished: finished.map((f): FinishedItem => ({
      key: f.taskId,
      at: f.finishedAt.toISOString(),
      roleKey: f.roleKey,
      line: finishedLine(f),
      href: f.href,
    })),
    lastTaskAt: lastTask?.toISOString() ?? null,
    now: now.toISOString(),
    tasksToday,
    afterEventId,
    currency: rules.invoices.fx.base,
  };
}

export type HomeData = Awaited<ReturnType<typeof loadHome>>;

async function urgentRoute(
  scope: ShellData['scope'],
  row: shipmentViewsRepo.ShipmentRow | undefined,
  now: Date,
  tz: string,
): Promise<UrgentRoute | null> {
  if (!row) return null;
  const [places, milestones] = await Promise.all([
    trackingRepo.mapShipments(scope, [row.id]),
    trackingRepo.milestonesFor(scope, [row.id]),
  ]);
  const p = places[0];
  const badge = routeBadge({
    mode: row.mode,
    stage: row.stage,
    milestones: milestones.get(row.id) ?? [],
    readyAt: p?.readyAt ?? null,
    etd: p?.etd ?? null,
    eta: p?.eta ?? null,
    atd: p?.atd ?? null,
    ata: p?.ata ?? null,
    originName: row.originName,
    destinationName: row.destinationName,
    destinationCode: p?.destinationCode ?? null,
    currentLocation: p?.currentLocation ?? null,
    now,
    timeZone: tz,
  });
  const origin = row.originName ?? '—';
  const destination = row.destinationName ?? '—';
  return {
    ref: row.ref,
    origin,
    destination,
    glyph: badge.glyph,
    progress: badge.progress,
    title: `${row.ref} · ${origin} → ${destination} · ${badge.from} · ${badge.to}${badge.estimated ? ' (estimated position)' : ''}`,
  };
}
