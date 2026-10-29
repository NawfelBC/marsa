import 'server-only';
import { CREW } from '@marsa/core/crew';
import {
  arcPath,
  clusterLanes,
  mapArc,
  mapPosition,
  pointAt,
  portCoordinates,
  portLocation,
  toMap,
} from '@marsa/core/geo';
import { modeLabel } from '@marsa/core/shipments';
import { needsAttention } from '@marsa/core/shipments';
import { shipmentViewsRepo, trackingRepo, type TenantDb } from '@marsa/db';

// The shipment map (FEATURES-WOW §5): every active shipment as an arc between its ports, its marker at
// the latest milestone or the schedule estimate (labelled which). Ports come from the UN/LOCODE table; a
// shipment whose ports are not in it is counted, not placed.

export type MapView = 'attention' | 'transit' | 'all';
export type MapMode = 'all' | 'sea' | 'air' | 'road';

export interface MapShipment {
  id: string;
  ref: string;
  family: 'sea' | 'air' | 'road';
  modeText: string;
  tone: 'crit' | 'warn' | 'ok' | 'info' | 'muted';
  attention: boolean;
  route: string;
  from: string;
  to: string;
  /** UN/LOCODEs of its two ports (their labels show when it is selected). */
  portCodes: [string, string];
  customer: string | null;
  status: string;
  keyDate: string;
  owner: string;
  arc: string;
  laneKey: string;
  marker: { x: number; y: number } | null;
  progress: number | null;
  position: string;
}

const TONE: Record<string, MapShipment['tone']> = {
  crit: 'crit',
  warn: 'warn',
  ok: 'ok',
  info: 'info',
  accent: 'info',
  muted: 'muted',
};

export async function loadMap(
  scope: TenantDb,
  input: { now: Date; timeZone: string; view: MapView; mode: MapMode },
) {
  const { now, timeZone: tz } = input;
  const rows = await shipmentViewsRepo.allRows(scope, { now, timeZone: tz });
  const ids = rows.map((r) => r.id);
  const [places, milestones] = await Promise.all([
    trackingRepo.mapShipments(scope, ids),
    trackingRepo.milestonesFor(scope, ids),
  ]);
  const byId = new Map(places.map((p) => [p.id, p]));
  const all: MapShipment[] = [];
  let unplaced = 0;
  const portUse = new Map<string, number>();
  for (const r of rows) {
    const p = byId.get(r.id);
    const a = p?.originCode ? portCoordinates(p.originCode) : null;
    const b = p?.destinationCode ? portCoordinates(p.destinationCode) : null;
    if (!p || !a || !b || p.originCode === p.destinationCode) {
      unplaced++;
      continue;
    }
    for (const c of [p.originCode!, p.destinationCode!]) portUse.set(c, (portUse.get(c) ?? 0) + 1);
    const family = r.mode === 'air' ? 'air' : r.mode === 'road' ? 'road' : 'sea';
    const from = toMap(a);
    const to = toMap(b);
    const pos = mapPosition({
      milestones: milestones.get(r.id) ?? [],
      etd: p.etd,
      eta: p.eta,
      atd: p.atd,
      ata: p.ata,
      originName: r.originName,
      destinationName: r.destinationName,
      destinationCode: p.destinationCode,
      now,
      timeZone: tz,
    });
    const point = pos.progress !== null ? pointAt(mapArc(from, to, family), pos.progress) : null;
    const attention = needsAttention(r.state);
    all.push({
      id: r.id,
      ref: r.ref,
      family,
      modeText: modeLabel(r.mode, r.containers, r.packageType),
      tone: attention
        ? (TONE[r.state.tone] ?? 'warn')
        : r.stage === 'booked' || r.stage === 'quoted'
          ? 'info'
          : 'ok',
      attention,
      route: `${r.originName ?? p.originCode} → ${r.destinationName ?? p.destinationCode}`,
      portCodes: [p.originCode!, p.destinationCode!],
      from: r.originName ?? p.originCode!,
      to: r.destinationName ?? p.destinationCode!,
      customer: r.customerName,
      status: r.state.label,
      keyDate: r.keyDate.label,
      owner: CREW[r.state.handledBy].title,
      arc: arcPath(from, to, family),
      laneKey: `${p.originCode}>${p.destinationCode}>${family}`,
      marker: point ? { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 } : null,
      progress: pos.progress,
      position: pos.label,
    });
  }
  // Attention first, then by reference: the list panel's order.
  all.sort((x, y) => Number(y.attention) - Number(x.attention) || x.ref.localeCompare(y.ref));
  const shown = all.filter(
    (s) =>
      (input.mode === 'all' || s.family === input.mode) &&
      (input.view === 'all' ||
        (input.view === 'attention' ? s.attention : s.progress !== null && s.progress > 0 && s.progress < 1)),
  );
  const clusters = clusterLanes(
    shown.map((s) => ({
      ...s,
      originCode: s.laneKey.split('>')[0]!,
      destinationCode: s.laneKey.split('>')[1]!,
      mode: s.family === 'sea' ? ('sea_fcl' as const) : s.family,
    })),
  );
  const hub = [...portUse.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
  const ports = [...portUse.keys()].map((code) => {
    const c = portCoordinates(code)!;
    const m = toMap(c);
    return { code, name: portLocation(code)?.name ?? code, x: m.x, y: m.y, hub: code === hub };
  });
  return {
    shipments: shown,
    lanes: clusters.clustered
      ? clusters.lanes.map((l) => ({
          key: l.key,
          count: l.items.length,
          family: l.family,
          arc: l.items[0]!.arc,
          tone: l.items.some((i) => i.tone === 'crit')
            ? 'crit'
            : l.items.some((i) => i.attention)
              ? 'warn'
              : 'ok',
        }))
      : null,
    ports,
    counts: {
      active: rows.length,
      attention:
        all.filter((s) => s.attention).length +
        rows.filter((r) => needsAttention(r.state) && !all.some((s) => s.id === r.id)).length,
      inTransit: all.filter((s) => s.progress !== null && s.progress > 0 && s.progress < 1).length,
      unplaced,
    },
  };
}

export type MapData = Awaited<ReturnType<typeof loadMap>>;
