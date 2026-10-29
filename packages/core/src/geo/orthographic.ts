// Orthographic projection for the landing hero globe (design/FEATURES-WOW.md §11): the globe is turned so
// (view.lon, view.lat) faces the viewer, then flattened along the line of sight. Only the front hemisphere
// is drawn, so every result says whether the point is visible.
import type { LonLat } from './projection';

export interface GlobeView {
  /** Longitude facing the viewer (degrees). */
  readonly lon: number;
  /** Latitude facing the viewer (degrees). */
  readonly lat: number;
  /** Sphere radius in screen units. */
  readonly radius: number;
}

export interface GlobePoint {
  /** Right of the globe centre. */
  readonly x: number;
  /** Below the globe centre (screen y points down). */
  readonly y: number;
  /** cos of the angle from the view centre: 1 facing the viewer, 0 on the limb, below 0 behind. */
  readonly depth: number;
  readonly visible: boolean;
}

const RAD = Math.PI / 180;
// cos(90°) is 6e-17 in floating point: a point exactly on the limb counts as behind it.
const LIMB = 1e-9;

/**
 * Projects a point raised `altitude` (a share of the radius) above the surface. A surface point is
 * visible when it is on the front hemisphere (depth > 0); a raised point behind the limb is still
 * visible while it sits outside the sphere's disc, so arcs lift off the edge instead of vanishing there.
 */
export function orthographic({ lon, lat }: LonLat, view: GlobeView, altitude = 0): GlobePoint {
  const phi = lat * RAD;
  const phi0 = view.lat * RAD;
  const dLambda = (lon - view.lon) * RAD;
  const cosPhi = Math.cos(phi);
  const cosDLambda = Math.cos(dLambda);
  const depth = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * cosPhi * cosDLambda;
  const r = view.radius * (1 + altitude);
  const x = r * cosPhi * Math.sin(dLambda);
  const y = -r * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * cosPhi * cosDLambda);
  const visible = depth > LIMB || x * x + y * y > view.radius * view.radius * (1 + LIMB);
  return { x, y, depth, visible };
}

/**
 * The surface projection for many points at once (the globe's ~4,500 land dots, every frame): reads
 * lon/lat pairs and writes x, y, depth triplets into `out`. Returns how many are on the front hemisphere.
 */
export function projectInto(lonLat: Float32Array, view: GlobeView, out: Float32Array): number {
  const count = lonLat.length >> 1;
  if (out.length < count * 3) throw new RangeError(`projectInto needs ${count * 3} slots, got ${out.length}`);
  const sinPhi0 = Math.sin(view.lat * RAD);
  const cosPhi0 = Math.cos(view.lat * RAD);
  const r = view.radius;
  let visible = 0;
  for (let i = 0; i < count; i++) {
    const phi = lonLat[2 * i + 1]! * RAD;
    const dLambda = (lonLat[2 * i]! - view.lon) * RAD;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const cosDLambda = Math.cos(dLambda);
    const depth = sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosDLambda;
    out[3 * i] = r * cosPhi * Math.sin(dLambda);
    out[3 * i + 1] = -r * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosDLambda);
    out[3 * i + 2] = depth;
    if (depth > LIMB) visible++;
  }
  return visible;
}
