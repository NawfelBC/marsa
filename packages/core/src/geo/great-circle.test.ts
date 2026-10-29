import { describe, expect, it } from 'vitest';
import { angularDistance, greatCircle, interpolate } from './great-circle';
import type { LonLat } from './projection';

const JEBEL_ALI = { lon: 55.06, lat: 25.01 };
const ROTTERDAM = { lon: 4.5, lat: 51.92 };
const DEG = Math.PI / 180;

describe('angularDistance (radians)', () => {
  it.each<[string, LonLat, LonLat, number]>([
    ['the same point', JEBEL_ALI, JEBEL_ALI, 0],
    ['a quarter turn on the equator', { lon: 0, lat: 0 }, { lon: 90, lat: 0 }, Math.PI / 2],
    ['equator to pole', { lon: 40, lat: 0 }, { lon: -10, lat: 90 }, Math.PI / 2],
    ['antipodes', { lon: 0, lat: 0 }, { lon: 180, lat: 0 }, Math.PI],
    // Jebel Ali to Rotterdam is about 5,150 km on a 6,371 km sphere.
    ['Jebel Ali to Rotterdam', JEBEL_ALI, ROTTERDAM, 5150 / 6371],
  ])('%s', (_label, a, b, expected) => {
    expect(angularDistance(a, b)).toBeCloseTo(expected, 2);
  });
});

describe('interpolate (slerp)', () => {
  it.each<[string, LonLat, LonLat, number, LonLat]>([
    ['the equator midpoint', { lon: 0, lat: 0 }, { lon: 90, lat: 0 }, 0.5, { lon: 45, lat: 0 }],
    ['a meridian midpoint', { lon: 0, lat: 0 }, { lon: 0, lat: 90 }, 0.5, { lon: 0, lat: 45 }],
    [
      'a third of the way along the equator',
      { lon: 0, lat: 0 },
      { lon: 90, lat: 0 },
      1 / 3,
      { lon: 30, lat: 0 },
    ],
    // The great circle between two points at 45°N bulges toward the pole.
    [
      'over the top between two northern points',
      { lon: -45, lat: 45 },
      { lon: 45, lat: 45 },
      0.5,
      { lon: 0, lat: 54.7356 },
    ],
    [
      'across the date line the short way',
      { lon: 170, lat: 0 },
      { lon: -170, lat: 0 },
      0.5,
      { lon: 180, lat: 0 },
    ],
  ])('%s', (_label, a, b, t, expected) => {
    const p = interpolate(a, b, t);
    expect(p.lat).toBeCloseTo(expected.lat, 3);
    // 180 and -180 are the same meridian.
    expect(Math.cos((p.lon - expected.lon) * DEG)).toBeCloseTo(1, 6);
  });

  it('returns the endpoints exactly at t = 0 and t = 1', () => {
    expect(interpolate(JEBEL_ALI, ROTTERDAM, 0)).toEqual(JEBEL_ALI);
    expect(interpolate(JEBEL_ALI, ROTTERDAM, 1)).toEqual(ROTTERDAM);
  });

  it('stays on the same point when both ends are equal', () => {
    for (const t of [0, 0.3, 0.5, 1]) {
      const p = interpolate(JEBEL_ALI, JEBEL_ALI, t);
      expect(p.lon).toBeCloseTo(JEBEL_ALI.lon, 9);
      expect(p.lat).toBeCloseTo(JEBEL_ALI.lat, 9);
    }
  });

  it.each<[string, LonLat, LonLat]>([
    ['on the equator', { lon: 0, lat: 0 }, { lon: 180, lat: 0 }],
    ['through the poles', { lon: 30, lat: 90 }, { lon: 30, lat: -90 }],
    ['anywhere', { lon: 55, lat: 25 }, { lon: -125, lat: -25 }],
  ])('picks one deterministic half circle between antipodes (%s)', (_label, a, b) => {
    const mid = interpolate(a, b, 0.5);
    // A quarter turn from both ends, and the same answer every time.
    expect(angularDistance(a, mid)).toBeCloseTo(Math.PI / 2, 6);
    expect(angularDistance(b, mid)).toBeCloseTo(Math.PI / 2, 6);
    expect(interpolate(a, b, 0.5)).toEqual(mid);
    expect(angularDistance(a, interpolate(a, b, 0.25))).toBeCloseTo(Math.PI / 4, 6);
  });
});

describe('greatCircle', () => {
  it('gives n points from start to end, evenly spaced, with exact endpoints', () => {
    const path = greatCircle(JEBEL_ALI, ROTTERDAM, 9);
    expect(path).toHaveLength(9);
    expect(path[0]).toEqual({ ...JEBEL_ALI, altitude: 0 });
    expect(path[8]).toEqual({ ...ROTTERDAM, altitude: 0 });
    const total = angularDistance(JEBEL_ALI, ROTTERDAM);
    for (let i = 1; i < 9; i++) expect(angularDistance(path[i - 1]!, path[i]!)).toBeCloseTo(total / 8, 9);
  });

  it.each<[string, number, number]>([
    ['a ship stays low', 0.04, 0.04],
    ['a plane flies higher', 0.12, 0.12],
  ])('lifts the middle by sin(πt) × h (%s)', (_label, lift, peak) => {
    const path = greatCircle(JEBEL_ALI, ROTTERDAM, 5, lift);
    expect(path.map((p) => p.altitude)).toEqual([
      0,
      expect.closeTo(lift * Math.SQRT1_2, 9),
      expect.closeTo(peak, 9),
      expect.closeTo(lift * Math.SQRT1_2, 9),
      expect.closeTo(0, 9),
    ]);
  });

  it.each<[number]>([[1], [0], [-3], [2.5], [Number.NaN]])('refuses %d points', (n) => {
    expect(() => greatCircle(JEBEL_ALI, ROTTERDAM, n)).toThrow(RangeError);
  });
});
