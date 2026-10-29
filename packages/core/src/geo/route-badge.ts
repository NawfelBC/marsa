import type { Mode, ShipmentStage } from '../enums';
import { localDateString } from '../time';
import { atPlace, type StoredMilestone } from '../tracking/milestones';
import { mapPosition } from './position';

// The route line on Home's attention cards (FEATURES-WOW §7): a ship, plane or truck badge at the
// shipment's position and a few words at either end ("Sailed 12 Oct" … "Arrives Thu 29"). The position is
// the Map's own (§5: the latest real milestone, else the schedule estimate, clamped), so the two pages
// always agree; the title says which it is, so nothing reads as live tracking.

export type RouteGlyph = 'ship' | 'plane' | 'truck';

export interface RouteBadgeInput {
  mode: Mode;
  stage: ShipmentStage;
  milestones: StoredMilestone[];
  readyAt: Date | null;
  etd: Date | null;
  eta: Date | null;
  atd: Date | null;
  ata: Date | null;
  originName: string | null;
  destinationName: string | null;
  destinationCode: string | null;
  /** The shipment's own short location ("Batha border"), kept for road key dates. */
  currentLocation: string | null;
  now: Date;
  timeZone: string;
}

export interface RouteBadge {
  glyph: RouteGlyph;
  /** 0 at the origin, 1 at the destination. */
  progress: number;
  /** Placed by the schedule between milestones (the title says "estimated position"). */
  estimated: boolean;
  /** False while quoted: the line is drawn dashed. */
  booked: boolean;
  from: string;
  to: string;
  /** The Map's words for the position, for the badge's title. */
  title: string;
}

const DAY_MS = 86_400_000;
const AFTER_DEPARTURE: ShipmentStage[] = ['in_transit', 'arrived', 'customs', 'delivered'];

/** "Thu 29" within six days either side of today, otherwise "12 Oct". */
export function nearDay(date: Date, now: Date, timeZone: string): string {
  const days = Math.round(
    (Date.parse(localDateString(date, timeZone)) - Date.parse(localDateString(now, timeZone))) / DAY_MS,
  );
  const options: Intl.DateTimeFormatOptions =
    Math.abs(days) <= 6 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(date).replace(',', '');
}

const VERBS: Record<RouteGlyph, { left: string; leaves: string }> = {
  ship: { left: 'Sailed', leaves: 'Sails' },
  plane: { left: 'Departed', leaves: 'Departs' },
  truck: { left: 'Left', leaves: 'Leaves' },
};

export function routeBadge(input: RouteBadgeInput): RouteBadge {
  const { now, timeZone: tz } = input;
  const glyph: RouteGlyph = input.mode === 'air' ? 'plane' : input.mode === 'road' ? 'truck' : 'ship';
  const day = (d: Date) => nearDay(d, now, tz);
  const verbs = VERBS[glyph];

  if (input.stage === 'quoted')
    return {
      glyph,
      progress: 0,
      estimated: false,
      booked: false,
      from: input.readyAt ? `Ready ${day(input.readyAt)}` : 'Quoted',
      to: 'Not booked yet',
      title: 'Not booked yet',
    };

  const actual = input.milestones
    .filter((m) => m.classifier === 'actual')
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  // The first departure is when it left; a later one (from a transhipment port) only ends that stop.
  const departures = actual.filter((m) => m.kind === 'departed');
  const departedAt = input.atd ?? departures.at(-1)?.at ?? null;
  const departed = departedAt !== null || AFTER_DEPARTURE.includes(input.stage);
  const position = mapPosition({
    milestones: input.milestones,
    etd: input.etd,
    eta: input.eta,
    atd: input.atd,
    ata: input.ata,
    originName: input.originName,
    destinationName: input.destinationName,
    destinationCode: input.destinationCode,
    now,
    timeZone: tz,
  });
  const progress = position.progress ?? 0;
  const past = (d: Date) => d.getTime() < now.getTime();
  const loading = actual.some((m) => m.kind === 'gate_in' || m.kind === 'loaded');
  const from = departedAt
    ? `${verbs.left} ${day(departedAt)}`
    : departed
      ? 'Under way'
      : loading
        ? 'Loading'
        : 'Booked';

  // Its stage says it arrived even when no arrival time or report does (customs alone may be a border).
  if (position.kind === 'arrived' || input.stage === 'arrived' || input.stage === 'delivered') {
    // Only a real arrival at the destination dates it; a planned ETA never does.
    const arrivedAt =
      input.ata ??
      actual.find(
        (m) =>
          m.kind === 'delivered' ||
          (['arrived', 'discharged'].includes(m.kind) &&
            atPlace(m, { code: input.destinationCode, name: input.destinationName })),
      )?.at ??
      null;
    return {
      glyph,
      progress: 1,
      estimated: false,
      booked: true,
      from,
      to: arrivedAt ? `Arrived ${day(arrivedAt)}` : 'Arrived',
      title: position.kind === 'arrived' ? position.label : 'Arrived',
    };
  }

  // A stop reported on the way (a transhipment, a border) says where it is rather than when it lands, until
  // a later departure says it moved on.
  const stop = actual.find(
    (m) =>
      ['transhipped', 'arrived', 'discharged'].includes(m.kind) &&
      !atPlace(m, { code: input.destinationCode, name: input.destinationName }),
  );
  const movedOn = stop && departures.some((d) => d.at > stop.at);
  const here =
    (movedOn ? null : stop?.locationName) ?? (glyph === 'truck' && departed ? input.currentLocation : null);
  // Dates already behind us read as what was planned, never as something that happened.
  const to = departed
    ? here
      ? `At ${here}`
      : input.eta
        ? past(input.eta)
          ? `Was due ${day(input.eta)}`
          : `Arrives ${day(input.eta)}`
        : 'Arrival not known'
    : input.etd
      ? past(input.etd)
        ? `Was due to leave ${day(input.etd)}`
        : `${verbs.leaves} ${day(input.etd)}`
      : 'No departure date yet';
  return {
    glyph,
    // Not reported as departed: it stays at the start, whatever the schedule says.
    progress: departed ? progress : 0,
    estimated: departed && position.kind === 'estimate',
    booked: true,
    from,
    to,
    title: position.label,
  };
}
