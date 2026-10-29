import { describe, expect, it } from 'vitest';
import {
  GLOBE_ROWS,
  decodeLandPoints,
  encodeLandRows,
  rowLatitude,
  rowSamples,
  sampleLongitude,
} from './land-codec';
import { LAND_POINTS, LAND_POINT_COUNT } from './land-points';

const emptyRows = () => Array.from({ length: GLOBE_ROWS }, () => [] as number[]);

describe('the globe sampling grid', () => {
  it.each<[number, number]>([
    [0, -89.25],
    [59, -0.75],
    [60, 0.75],
    [119, 89.25],
  ])('row %d sits at %d°', (row, lat) => {
    expect(rowLatitude(row)).toBeCloseTo(lat, 9);
  });

  it('thins rows toward the poles so dots stay evenly spaced on the sphere', () => {
    expect(rowSamples(60)).toBe(240);
    expect(rowSamples(80)).toBe(Math.round(240 * Math.cos((30.75 * Math.PI) / 180)));
    expect(rowSamples(119)).toBeGreaterThanOrEqual(1);
    expect(rowSamples(119)).toBeLessThan(10);
  });

  it('centres each sample in its slot', () => {
    expect(sampleLongitude(60, 0)).toBeCloseTo(-179.25, 9);
    expect(sampleLongitude(60, 239)).toBeCloseTo(179.25, 9);
  });
});

describe('encodeLandRows / decodeLandPoints', () => {
  it('round-trips runs, single samples and empty rows', () => {
    const rows = emptyRows();
    rows[60] = [0, 1, 2, 3, 10, 200, 201];
    rows[61] = [42];
    const encoded = encodeLandRows(rows);
    expect(encoded.split('|')[60]).toBe('0.4,a.1,5k.2');
    const points = decodeLandPoints(encoded);
    expect(points).toHaveLength(2 * 8);
    expect(points[0]).toBeCloseTo(sampleLongitude(60, 0), 4);
    expect(points[1]).toBeCloseTo(rowLatitude(60), 4);
    expect(points[14]).toBeCloseTo(sampleLongitude(61, 42), 4);
    expect(points[15]).toBeCloseTo(rowLatitude(61), 4);
  });

  it('decodes nothing to no points', () => {
    expect(decodeLandPoints(encodeLandRows(emptyRows()))).toHaveLength(0);
    expect(decodeLandPoints('')).toHaveLength(0);
  });

  it.each<[string]>([['0.4,zz'], ['x.y.z,!.1'], ['.']])('rejects a malformed run (%j)', (bad) => {
    expect(() => decodeLandPoints(bad)).toThrow(/bad land run/);
  });
});

describe('the generated land points (pnpm geo:generate)', () => {
  const points = decodeLandPoints(LAND_POINTS);

  it('holds about 4–5k points, as many as it says', () => {
    expect(points.length / 2).toBe(LAND_POINT_COUNT);
    expect(LAND_POINT_COUNT).toBeGreaterThan(4000);
    expect(LAND_POINT_COUNT).toBeLessThan(5000);
  });

  it('every point is a real lon/lat, north of Antarctica', () => {
    for (let i = 0; i < points.length; i += 2) {
      expect(Math.abs(points[i]!)).toBeLessThanOrEqual(180);
      expect(points[i + 1]!).toBeGreaterThanOrEqual(-60);
      expect(points[i + 1]!).toBeLessThanOrEqual(90);
    }
  });

  it.each<[string, number, number, boolean]>([
    ['the Arabian peninsula (Rub al Khali)', 49.5, 20, true],
    ['the middle of the Indian Ocean', 75, -20, false],
    ['the Sahara', 10, 24, true],
    ['the middle of the Atlantic', -35, 15, false],
  ])('has land under %s: %s', (_label, lon, lat, land) => {
    let nearest = Infinity;
    for (let i = 0; i < points.length; i += 2)
      nearest = Math.min(nearest, Math.hypot(points[i]! - lon, points[i + 1]! - lat));
    expect(nearest < 1.2).toBe(land);
  });
});
