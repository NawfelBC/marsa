// The shipment map's arcs (design/screens/ShipMap.dc.html): a quadratic Bézier from origin to
// destination whose control point sits off the chord's midpoint, perpendicular to it, always on the
// upper side of the map. The bow is a share of the chord, by mode, so short Gulf hops stay flat and long
// lanes curve like routes: 22% sea, 32% air (planes arc higher), 8% road.
import type { MapPoint } from './projection';

export type ArcMode = 'sea' | 'air' | 'road';

export const ARC_BOW: Readonly<Record<ArcMode, number>> = { sea: 0.22, air: 0.32, road: 0.08 };

export interface MapArc {
  readonly from: MapPoint;
  readonly control: MapPoint;
  readonly to: MapPoint;
}

export function mapArc(from: MapPoint, to: MapPoint, mode: ArcMode = 'sea'): MapArc {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  // The perpendicular (−dy, dx), turned to point up the map (y < 0); east when the chord is vertical.
  let nx = -dy;
  let ny = dx;
  if (ny > 0 || (ny === 0 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const bow = ARC_BOW[mode];
  return {
    from,
    control: { x: (from.x + to.x) / 2 + nx * bow, y: (from.y + to.y) / 2 + ny * bow },
    to,
  };
}

// One decimal like the design; Math.round turns -0.04 into -0, which toFixed prints as "0.0".
const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** SVG path data for the arc from `from` to `to`: "M x yQ cx cy x y". */
export function arcPath(from: MapPoint, to: MapPoint, mode: ArcMode = 'sea'): string {
  const { control } = mapArc(from, to, mode);
  return `M${fmt(from.x)} ${fmt(from.y)}Q${fmt(control.x)} ${fmt(control.y)} ${fmt(to.x)} ${fmt(to.y)}`;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** The point at Bézier parameter t (0 at the origin, 1 at the destination), as the design places markers. */
export function pointAt({ from, control, to }: MapArc, t: number): MapPoint {
  const u = clamp01(t);
  const a = (1 - u) * (1 - u);
  const b = 2 * u * (1 - u);
  const c = u * u;
  return { x: a * from.x + b * control.x + c * to.x, y: a * from.y + b * control.y + c * to.y };
}

/** The unit direction of travel at t, to rotate a marker; east for a zero-length arc. */
export function tangentAt({ from, control, to }: MapArc, t: number): MapPoint {
  const u = clamp01(t);
  const x = 2 * (1 - u) * (control.x - from.x) + 2 * u * (to.x - control.x);
  const y = 2 * (1 - u) * (control.y - from.y) + 2 * u * (to.y - control.y);
  const length = Math.hypot(x, y);
  return length === 0 ? { x: 1, y: 0 } : { x: x / length, y: y / length };
}
