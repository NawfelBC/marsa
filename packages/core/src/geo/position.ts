import type { Mode } from '../enums';
import { atPlace, MILESTONE_WORDS, SOURCE_WORDS, type StoredMilestone } from '../tracking/milestones';
import { scheduleProgress } from './progress';

// Where a shipment's marker sits on the map (FEATURES-WOW §5): the latest real milestone first (departed,
// transhipped, arrived), and between milestones an estimate from the schedule, (now − ATD or ETD) ÷
// (ETA − ATD or ETD), clamped. The card always says which one it is. A live position (AIS, later) would
// override both and say "live · 12 min ago".

export type PositionKind = 'arrived' | 'estimate' | 'planned' | 'live' | 'unknown';

export interface MapPosition {
  kind: PositionKind;
  /** 0–1 along the arc; null when there is nothing to place it by. */
  progress: number | null;
  /** "Departed Ningbo 21 Oct · estimated position", "Arrived Jebel Ali 09:40". */
  label: string;
}

const short = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: tz }).format(d);
const hhmm = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: tz,
  }).format(d);

export function mapPosition(input: {
  milestones: StoredMilestone[];
  etd: Date | null;
  eta: Date | null;
  atd: Date | null;
  ata: Date | null;
  originName: string | null;
  destinationName: string | null;
  /** Only an arrival or discharge at the destination is "arrived" (B181). */
  destinationCode?: string | null;
  now: Date;
  timeZone: string;
  live?: { progress: number; at: Date } | null;
}): MapPosition {
  const { now, timeZone: tz } = input;
  if (input.live) {
    const minutes = Math.max(0, Math.round((now.getTime() - input.live.at.getTime()) / 60_000));
    return { kind: 'live', progress: input.live.progress, label: `live · ${minutes} min ago` };
  }
  const actual = input.milestones
    .filter(
      (m) =>
        m.classifier === 'actual' &&
        ['departed', 'transhipped', 'arrived', 'discharged', 'delivered'].includes(m.kind),
    )
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  const latest = actual[0];
  const atDestination =
    latest &&
    (latest.kind === 'delivered' ||
      (['arrived', 'discharged'].includes(latest.kind) &&
        atPlace(latest, { code: input.destinationCode ?? null, name: input.destinationName })));
  const arrivedAt = input.ata ?? (atDestination ? latest.at : null);
  if (arrivedAt) {
    const where = input.destinationName ?? latest?.locationName ?? '';
    const from = latest ? ` · from the ${SOURCE_WORDS[latest.source]}` : '';
    // A date-only report has no time to show (never a made-up 16:00).
    const dateOnly = !input.ata && latest?.dateOnly;
    const when = dateOnly ? short(arrivedAt, tz) : hhmm(arrivedAt, tz);
    return {
      kind: 'arrived',
      progress: 1,
      label: `Arrived ${where} ${when}${from}`.replace('  ', ' '),
    };
  }
  const progress = scheduleProgress({ now, atd: input.atd, etd: input.etd, eta: input.eta });
  if (latest) {
    const place = latest.locationName ?? latest.locationCode ?? '';
    return {
      kind: 'estimate',
      progress,
      label: `${MILESTONE_WORDS[latest.kind]} ${place} ${short(latest.at, tz)} · estimated position`.replace(
        '  ',
        ' ',
      ),
    };
  }
  if (input.atd)
    return {
      kind: 'estimate',
      progress,
      label: `Departed ${input.originName ?? ''} ${short(input.atd, tz)} · estimated position`.replace(
        '  ',
        ' ',
      ),
    };
  if (input.etd && input.etd > now)
    return { kind: 'planned', progress: 0, label: `Not departed · ETD ${short(input.etd, tz)}` };
  if (progress !== null)
    return { kind: 'estimate', progress, label: 'Estimated from the schedule · no departure reported' };
  return { kind: 'unknown', progress: null, label: 'No departure or arrival reported yet' };
}

export interface LaneItem {
  id: string;
  originCode: string;
  destinationCode: string;
  mode: Mode;
}

/**
 * Above `threshold` shipments the map draws one arc per lane (thicker, with its count) and the shipments of
 * a lane only once it is selected (§5 clustering).
 */
export function clusterLanes<T extends LaneItem>(
  items: T[],
  threshold = 60,
): {
  clustered: boolean;
  lanes: Array<{
    key: string;
    originCode: string;
    destinationCode: string;
    family: 'sea' | 'air' | 'road';
    items: T[];
  }>;
} {
  const lanes = new Map<
    string,
    { key: string; originCode: string; destinationCode: string; family: 'sea' | 'air' | 'road'; items: T[] }
  >();
  for (const it of items) {
    const family = it.mode === 'air' ? 'air' : it.mode === 'road' ? 'road' : 'sea';
    const key = `${it.originCode}>${it.destinationCode}>${family}`;
    const lane = lanes.get(key) ?? {
      key,
      originCode: it.originCode,
      destinationCode: it.destinationCode,
      family,
      items: [],
    };
    lane.items.push(it);
    lanes.set(key, lane);
  }
  return {
    clustered: items.length > threshold,
    lanes: [...lanes.values()].sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key)),
  };
}
