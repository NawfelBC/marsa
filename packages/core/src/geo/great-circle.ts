// Great-circle paths: the shortest route between two places on the sphere, used for the globe's lanes
// (design/FEATURES-WOW.md §11). Spherical linear interpolation (slerp) on unit vectors.
import type { LonLat } from './projection';

export interface GlobePosition extends LonLat {
  /** Height above the surface as a share of the radius (0 on the ground). */
  readonly altitude: number;
}

type Vec = readonly [number, number, number];

const RAD = Math.PI / 180;
// Below this angle two points are the same place; within it of π they are antipodes.
const EPS = 1e-12;

const toVec = ({ lon, lat }: LonLat): Vec => {
  const phi = lat * RAD;
  const lambda = lon * RAD;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
};

const toLonLat = ([x, y, z]: Vec): LonLat => ({
  lon: Math.atan2(y, x) / RAD,
  lat: Math.asin(Math.max(-1, Math.min(1, z))) / RAD,
});

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Central angle between two places, in radians (0 to π). */
export function angularDistance(a: LonLat, b: LonLat): number {
  // atan2 of |a×b| and a·b stays accurate for tiny and near-antipodal angles, unlike acos.
  const u = toVec(a);
  const v = toVec(b);
  const cross = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
  return Math.atan2(cross, dot(u, v));
}

/**
 * A unit vector a quarter turn from `u`, used as the direction of travel between antipodes, where every
 * great circle is equally short: the one through the poles, or along the equator when `u` is a pole.
 */
function perpendicular(u: Vec): Vec {
  const [x, y, z] = u;
  const horizontal = Math.hypot(x, y);
  if (horizontal < EPS) return [1, 0, 0];
  return [(-z * x) / horizontal, (-z * y) / horizontal, horizontal];
}

/** The point a share `t` (0–1) of the way from a to b along the great circle. */
export function interpolate(a: LonLat, b: LonLat, t: number): LonLat {
  if (t === 0) return a;
  if (t === 1) return b;
  const u = toVec(a);
  const v = toVec(b);
  const d = angularDistance(a, b);
  if (d < EPS) return a;
  if (Math.PI - d < EPS) {
    const w = perpendicular(u);
    const c = Math.cos(Math.PI * t);
    const s = Math.sin(Math.PI * t);
    return toLonLat([u[0] * c + w[0] * s, u[1] * c + w[1] * s, u[2] * c + w[2] * s]);
  }
  const k0 = Math.sin((1 - t) * d) / Math.sin(d);
  const k1 = Math.sin(t * d) / Math.sin(d);
  return toLonLat([u[0] * k0 + v[0] * k1, u[1] * k0 + v[1] * k1, u[2] * k0 + v[2] * k1]);
}

/**
 * `n` evenly spaced points from a to b (both included), lifted by `lift × sin(πt)`: zero at the ports,
 * highest mid-route (the globe raises planes higher than ships).
 */
export function greatCircle(a: LonLat, b: LonLat, n: number, lift = 0): GlobePosition[] {
  if (!Number.isInteger(n) || n < 2) throw new RangeError(`greatCircle needs at least 2 points, got ${n}`);
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const { lon, lat } = interpolate(a, b, t);
    // sin(π) is 1e-16, not 0: the last point sits exactly on the ground.
    return { lon, lat, altitude: i === n - 1 ? 0 : lift * Math.sin(Math.PI * t) };
  });
}
