import { describe, expect, it } from 'vitest';
import { orthographic, projectInto, type GlobeView } from './orthographic';

const R = 100;
const atNullIsland: GlobeView = { lon: 0, lat: 0, radius: R };

describe('orthographic: a globe seen from (lon, lat), screen y pointing down', () => {
  it.each<[string, number, number, number, number, number, boolean]>([
    // label, lon, lat, x, y, depth, visible
    ['the centre of the view', 0, 0, 0, 0, 1, true],
    ['90° east sits on the right limb (hidden)', 90, 0, R, 0, 0, false],
    ['90° west sits on the left limb (hidden)', -90, 0, -R, 0, 0, false],
    ['the north pole sits on the top limb (hidden)', 0, 90, 0, -R, 0, false],
    ['45° north is up, in front', 0, 45, 0, -R * Math.SQRT1_2, Math.SQRT1_2, true],
    ['30° east is right, in front', 30, 0, R / 2, 0, Math.sqrt(3) / 2, true],
    ['the antipode is behind', 180, 0, 0, 0, -1, false],
    ['120° east is on the back side', 120, 0, R * Math.sin((120 * Math.PI) / 180), 0, -0.5, false],
    [
      'just inside the limb is visible',
      89.9,
      0,
      R * Math.sin((89.9 * Math.PI) / 180),
      0,
      Math.cos((89.9 * Math.PI) / 180),
      true,
    ],
    [
      'just past the limb is not',
      90.1,
      0,
      R * Math.sin((90.1 * Math.PI) / 180),
      0,
      Math.cos((90.1 * Math.PI) / 180),
      false,
    ],
  ])('%s', (_label, lon, lat, x, y, depth, visible) => {
    const p = orthographic({ lon, lat }, atNullIsland);
    expect(p.x).toBeCloseTo(x, 9);
    expect(p.y).toBeCloseTo(y, 9);
    expect(p.depth).toBeCloseTo(depth, 9);
    expect(p.visible).toBe(visible);
  });

  it('centres the view on its own lon/lat (the Gulf)', () => {
    const p = orthographic({ lon: 55.06, lat: 25.01 }, { lon: 55.06, lat: 25.01, radius: 350 });
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(p.depth).toBeCloseTo(1, 9);
  });

  it('a view tilted north shows the north pole above the centre and the south pole hidden', () => {
    const view = { lon: 0, lat: 30, radius: R };
    const north = orthographic({ lon: 0, lat: 90 }, view);
    expect(north.visible).toBe(true);
    expect(north.y).toBeCloseTo(-R * Math.cos((30 * Math.PI) / 180), 9);
    expect(orthographic({ lon: 0, lat: -90 }, view).visible).toBe(false);
  });

  it.each<[string, number, number, number, boolean]>([
    // label, lon, lat, altitude (share of the radius), visible
    ['a raised point on the front is visible', 10, 0, 0.1, true],
    ['a raised point just behind the limb shows beyond the edge', 95, 0, 0.1, true],
    ['a raised point well behind is hidden by the sphere', 150, 0, 0.1, false],
    ['a point on the limb, raised, peeks out', 90, 0, 0.01, true],
  ])('%s', (_label, lon, lat, altitude, visible) => {
    const p = orthographic({ lon, lat }, atNullIsland, altitude);
    expect(p.visible).toBe(visible);
  });

  it('altitude scales the distance from the centre', () => {
    const flat = orthographic({ lon: 30, lat: 20 }, atNullIsland);
    const raised = orthographic({ lon: 30, lat: 20 }, atNullIsland, 0.2);
    expect(raised.x).toBeCloseTo(flat.x * 1.2, 9);
    expect(raised.y).toBeCloseTo(flat.y * 1.2, 9);
    expect(raised.depth).toBeCloseTo(flat.depth, 9);
  });
});

describe('projectInto: the same projection for many points, without allocating', () => {
  it('writes x, y, depth per point and counts the visible ones', () => {
    const points = new Float32Array([0, 0, 90, 0, 180, 0, 30, 45]);
    const out = new Float32Array(12);
    const view = { lon: 10, lat: 5, radius: 200 };
    const visible = projectInto(points, view, out);
    expect(visible).toBe(3);
    for (let i = 0; i < 4; i++) {
      const single = orthographic({ lon: points[2 * i]!, lat: points[2 * i + 1]! }, view);
      expect(out[3 * i]).toBeCloseTo(single.x, 3);
      expect(out[3 * i + 1]).toBeCloseTo(single.y, 3);
      expect(out[3 * i + 2]).toBeCloseTo(single.depth, 5);
    }
  });

  it('refuses an output buffer that is too small', () => {
    expect(() => projectInto(new Float32Array(4), atNullIsland, new Float32Array(5))).toThrow(RangeError);
  });
});
