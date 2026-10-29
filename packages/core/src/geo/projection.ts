// The shipment map's coordinate system, fixed by the design (design/screens/ShipMap.dc.html): an
// equirectangular window from 62°W to 138°E and from 62°N to 40°S, 7 units per degree, viewBox
// 0 0 1400 714. It frames the Gulf forwarders' world (Santos to Ningbo, Rotterdam to Durban); the
// generated land dots (apps/web/public/geo/world-dots.svg) and every arc and marker share it.
//
// This file imports nothing so scripts/geo/generate-land.mjs can load it directly with Node's type
// stripping: the generator and the app cannot drift apart.

export interface LonLat {
  readonly lon: number;
  readonly lat: number;
}

export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

export const MAP_VIEW = {
  width: 1400,
  height: 714,
  /** Longitude at x = 0. */
  west: -62,
  /** Latitude at y = 0. */
  north: 62,
  unitsPerDegree: 7,
  /** The land grid is sampled every 1.5°. */
  dotStep: 10.5,
} as const;

/** Longitude in [-180, 180). */
export function wrapLongitude(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** lon/lat (degrees) → map x/y: x = (lon + 62) × 7, y = (62 − lat) × 7. */
export function toMap({ lon, lat }: LonLat): MapPoint {
  return {
    x: (wrapLongitude(lon) - MAP_VIEW.west) * MAP_VIEW.unitsPerDegree,
    y: (MAP_VIEW.north - lat) * MAP_VIEW.unitsPerDegree,
  };
}

/** map x/y → lon/lat (degrees); the inverse of toMap inside the window. */
export function fromMap({ x, y }: MapPoint): LonLat {
  return {
    lon: x / MAP_VIEW.unitsPerDegree + MAP_VIEW.west,
    lat: MAP_VIEW.north - y / MAP_VIEW.unitsPerDegree,
  };
}

/** Inside the viewBox: places outside it (the Americas west of 62°W, Japan) have no dot to sit on. */
export function isOnMap({ x, y }: MapPoint): boolean {
  return x >= 0 && x <= MAP_VIEW.width && y >= 0 && y <= MAP_VIEW.height;
}
