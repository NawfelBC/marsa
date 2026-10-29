import { describe, expect, it } from 'vitest';
import { MAP_VIEW, fromMap, isOnMap, toMap } from './projection';

describe('toMap: the dot-matrix map coordinates (design/screens/ShipMap.dc.html)', () => {
  // The design's own port positions (its arcs and port circles), from their real coordinates.
  it.each<[string, number, number, number, number]>([
    ['the top-left corner', -62, 62, 0, 0],
    ['the bottom-right corner', 138, -40, 1400, 714],
    ['Jebel Ali', 55.06, 25.01, 819.4, 258.9],
    ['Ningbo', 121.55, 29.87, 1284.9, 224.9],
    ['Santos', -46.33, -23.96, 109.7, 601.7],
    ['Frankfurt airport', 8.57, 50.04, 494.0, 83.7],
    ['Mombasa', 39.67, -4.04, 711.7, 462.3],
    ['the equator on the prime meridian', 0, 0, 434, 434],
  ])('%s', (_label, lon, lat, x, y) => {
    const p = toMap({ lon, lat });
    // The design rounds to one decimal.
    expect(Math.abs(p.x - x)).toBeLessThanOrEqual(0.051);
    expect(Math.abs(p.y - y)).toBeLessThanOrEqual(0.051);
  });

  it.each<[number, number]>([
    [180, -180],
    [190, -170],
    [-190, 170],
    [540, -180],
  ])('wraps longitude %d to %d before projecting', (lon, wrapped) => {
    expect(toMap({ lon, lat: 0 }).x).toBeCloseTo(toMap({ lon: wrapped, lat: 0 }).x, 9);
  });

  it('dots sit 1.5° apart (10.5 units)', () => {
    expect(MAP_VIEW.dotStep).toBe(1.5 * MAP_VIEW.unitsPerDegree);
    expect(toMap({ lon: -60.5, lat: 60.5 })).toEqual({ x: 10.5, y: 10.5 });
  });
});

describe('fromMap', () => {
  it.each<[number, number]>([
    [55.06, 25.01],
    [-62, 62],
    [138, -40],
    [0, 0],
    [121.55, 29.87],
  ])('inverts toMap at %d, %d', (lon, lat) => {
    const back = fromMap(toMap({ lon, lat }));
    expect(back.lon).toBeCloseTo(lon, 9);
    expect(back.lat).toBeCloseTo(lat, 9);
  });
});

describe('isOnMap', () => {
  it.each<[string, number, number, boolean]>([
    ['Jebel Ali', 55.06, 25.01, true],
    ['the map corner', -62, 62, true],
    ['New York (west of the window)', -73.78, 40.64, false],
    ['Tokyo (east of the window)', 139.77, 35.68, false],
    ['Oslo (north of the window)', 10.75, 63.5, false],
    ['Cape Horn (south of the window)', -67.27, -55.98, false],
  ])('%s', (_label, lon, lat, on) => {
    expect(isOnMap(toMap({ lon, lat }))).toBe(on);
  });
});
