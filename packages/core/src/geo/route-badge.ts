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
  const departedAt = input.atd ?? actual.find((m) => m.kind === 'departed')?.at ?? null;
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
  const loading = actual.some((m) => m.kind === 'gate_in' || m.kind === 'loaded');
  const from = departedAt
    ? `${verbs.left} ${day(departedAt)}`
    : departed
      ? 'Under way'
      : loading
        ? 'Loading'
        : 'Booked';

  if (position.kind === 'arrived') {
    const arrivedAt =
      input.ata ??
      actual.find((m) => ['arrived', 'discharged', 'delivered'].includes(m.kind))?.at ??
      input.eta;
    return {
      glyph,
      progress: 1,
      estimated: false,
      booked: true,
      from,
      to: arrivedAt ? `Arrived ${day(arrivedAt)}` : 'Arrived',
      title: position.label,
    };
  }

  // A stop reported on the way (a transhipment, a border) says where it is rather than when it lands.
  const stop = actual.find(
    (m) =>
      ['transhipped', 'arrived', 'discharged'].includes(m.kind) &&
      !atPlace(m, { code: input.destinationCode, name: input.destinationName }),
  );
  const here = stop?.locationName ?? (glyph === 'truck' && departed ? input.currentLocation : null);
  const to =
    departed && here
      ? `At ${here}`
      : !departed && input.etd && input.etd > now
        ? `${verbs.leaves} ${day(input.etd)}`
        : input.eta
          ? `Arrives ${day(input.eta)}`
          : departed
            ? 'Arrival not known'
            : 'No sailing date yet';
  return {
    glyph,
    progress: departed || position.kind === 'estimate' ? progress : 0,
    estimated: position.kind === 'estimate',
    booked: true,
    from,
    to,
    title: position.label,
  };
}
