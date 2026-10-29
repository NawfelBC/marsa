import { describe, expect, it } from 'vitest';
import { arcPath, mapArc, pointAt, tangentAt, type ArcMode } from './map-arc';
import type { MapPoint } from './projection';

const JEBEL_ALI = { x: 819.4, y: 258.9 };
const DXB = { x: 821.5, y: 257.2 };

describe('arcPath: the design arcs (design/screens/ShipMap.dc.html)', () => {
  // Every arc of the design, from its own endpoints: the control point is bowed off the chord's midpoint,
  // always toward the top of the map, by 22% (sea), 32% (air) or 8% (road) of the chord.
  it.each<[string, MapPoint, MapPoint, ArcMode, string]>([
    [
      'Ningbo → Jebel Ali',
      { x: 1284.9, y: 224.9 },
      JEBEL_ALI,
      'sea',
      'M1284.9 224.9Q1044.7 139.5 819.4 258.9',
    ],
    ['Jebel Ali → Mundra', JEBEL_ALI, { x: 921.9, y: 274.8 }, 'sea', 'M819.4 258.9Q874.2 244.3 921.9 274.8'],
    ['Dubai → Frankfurt', DXB, { x: 494.0, y: 83.7 }, 'air', 'M821.5 257.2Q713.3 65.7 494.0 83.7'],
    ['Jebel Ali → Riyadh', JEBEL_ALI, { x: 760.8, y: 261.0 }, 'road', 'M819.4 258.9Q789.9 255.3 760.8 261.0'],
    ['Santos → Jebel Ali', { x: 109.7, y: 601.7 }, JEBEL_ALI, 'sea', 'M109.7 601.7Q389.1 274.2 819.4 258.9'],
    ['Shenzhen → Dubai', { x: 1232.4, y: 276.2 }, DXB, 'air', 'M1232.4 276.2Q1033.0 135.2 821.5 257.2'],
    ['Jebel Ali → Mombasa', JEBEL_ALI, { x: 711.7, y: 462.3 }, 'sea', 'M819.4 258.9Q720.8 336.9 711.7 462.3'],
    ['Dubai → Almaty', DXB, { x: 972.6, y: 131.3 }, 'air', 'M821.5 257.2Q856.8 145.9 972.6 131.3'],
    ['Jebel Ali → Dammam', JEBEL_ALI, { x: 784.7, y: 249.0 }, 'sea', 'M819.4 258.9Q804.2 246.3 784.7 249.0'],
    ['Jebel Ali → Muscat', JEBEL_ALI, { x: 844.1, y: 268.7 }, 'road', 'M819.4 258.9Q832.6 261.9 844.1 268.7'],
  ])('%s', (_label, from, to, mode, d) => {
    // The design computed from unrounded port positions: within a tenth of a unit.
    const numbers = (path: string) => path.match(/-?[\d.]+/g)!.map(Number);
    const got = numbers(arcPath(from, to, mode));
    expect(arcPath(from, to, mode)).toMatch(/^M[\d.]+ [\d.]+Q[\d.]+ [\d.]+ [\d.]+ [\d.]+$/);
    numbers(d).forEach((n, i) => expect(Math.abs(got[i]! - n)).toBeLessThanOrEqual(0.15));
  });

  it('draws sea arcs by default', () => {
    expect(arcPath({ x: 0, y: 0 }, { x: 100, y: 0 })).toBe('M0.0 0.0Q50.0 -22.0 100.0 0.0');
  });

  it.each<[string, MapPoint, MapPoint, MapPoint]>([
    ['southward: bows east', { x: 0, y: 0 }, { x: 0, y: 100 }, { x: 22, y: 50 }],
    ['northward: bows east', { x: 0, y: 100 }, { x: 0, y: 0 }, { x: 22, y: 50 }],
  ])('a vertical chord has no "up" side (%s)', (_label, from, to, control) => {
    const arc = mapArc(from, to);
    expect(arc.control.x).toBeCloseTo(control.x, 9);
    expect(arc.control.y).toBeCloseTo(control.y, 9);
  });

  it('a zero-length arc stays on its point', () => {
    expect(arcPath(JEBEL_ALI, JEBEL_ALI)).toBe('M819.4 258.9Q819.4 258.9 819.4 258.9');
  });

  it('never prints negative zero', () => {
    expect(arcPath({ x: -0.01, y: -0.04 }, { x: 0, y: 0 })).not.toContain('-0.0');
  });
});

describe('pointAt and tangentAt: markers on an arc', () => {
  const arc = mapArc({ x: 1284.9, y: 224.9 }, JEBEL_ALI, 'sea');

  it.each<[number, MapPoint]>([
    [0, { x: 1284.9, y: 224.9 }],
    [1, JEBEL_ALI],
    // The design's marker for Ningbo → Jebel Ali at 72%.
    [0.72, { x: 946.7, y: 208.1 }],
  ])('at t = %d', (t, expected) => {
    const p = pointAt(arc, t);
    expect(Math.abs(p.x - expected.x)).toBeLessThan(0.1);
    expect(Math.abs(p.y - expected.y)).toBeLessThan(0.1);
  });

  it.each<[number]>([[-0.5], [1.5]])('clamps t = %d into the arc', (t) => {
    expect(pointAt(arc, t)).toEqual(pointAt(arc, t < 0 ? 0 : 1));
  });

  it('the tangent is a unit vector pointing along the travel', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const v = tangentAt(arc, t);
      expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 9);
      // Ningbo → Jebel Ali runs west.
      expect(v.x).toBeLessThan(0);
    }
    // Climbing at the start, descending at the end (screen y points down).
    expect(tangentAt(arc, 0).y).toBeLessThan(0);
    expect(tangentAt(arc, 1).y).toBeGreaterThan(0);
    // Level at the top of a symmetric arc.
    const level = mapArc({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(tangentAt(level, 0.5).y).toBeCloseTo(0, 9);
    expect(tangentAt(level, 0.5).x).toBeCloseTo(1, 9);
  });

  it('the tangent of a zero-length arc points east', () => {
    expect(tangentAt(mapArc(JEBEL_ALI, JEBEL_ALI), 0.5)).toEqual({ x: 1, y: 0 });
  });
});
