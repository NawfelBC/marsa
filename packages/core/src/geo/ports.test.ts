import { describe, expect, it } from 'vitest';
import { LOCODES } from '../locodes';
import { angularDistance } from './great-circle';
import { knownPortCodes, portCoordinates, portLocation, type PortKind } from './ports';

const KM = 6371;

describe('portCoordinates', () => {
  // Reference positions (Wikipedia / the airport authority), to within 25 km.
  it.each<[string, number, number]>([
    ['AEJEA', 55.06, 25.01],
    ['AEDXB', 55.36, 25.25],
    ['CNNGB', 121.55, 29.87],
    ['INMUN', 69.7, 22.74],
    ['KEMBA', 39.67, -4.04],
    ['NLRTM', 4.48, 51.92],
    ['BRSSZ', -46.33, -23.96],
    ['DEFRA', 8.57, 50.04],
    ['CNSZX', 114.06, 22.54],
    ['USNYC', -74.0, 40.71],
    ['KZALA', 76.95, 43.24],
    ['SGSIN', 103.85, 1.29],
    ['SARUH', 46.72, 24.69],
    ['OMMCT', 58.54, 23.61],
    ['SADMM', 50.1, 26.43],
  ])('%s', (code, lon, lat) => {
    const p = portCoordinates(code);
    expect(p).not.toBeNull();
    expect(angularDistance(p!, { lon, lat }) * KM).toBeLessThan(25);
  });

  it.each<[string]>([['XXXXX'], [''], ['AEJE'], ['ZZZZZ']])('is null for an unknown code (%j)', (code) => {
    expect(portCoordinates(code)).toBeNull();
    expect(portLocation(code)).toBeNull();
  });

  it('reads codes the way people type them', () => {
    expect(portCoordinates(' ae jea ')).toEqual(portCoordinates('AEJEA'));
  });
});

describe('portLocation', () => {
  it.each<[string, string, string, PortKind]>([
    ['AEJEA', 'Jebel Ali', 'AE', 'sea'],
    ['DEFRA', 'Frankfurt', 'DE', 'air'],
    ['SARUH', 'Riyadh', 'SA', 'inland'],
    ['AEHAT', 'Hatta', 'AE', 'road'],
  ])('%s', (code, name, country, kind) => {
    expect(portLocation(code)).toMatchObject({ code, name, country, kind });
  });
});

describe('the table', () => {
  const codes = knownPortCodes();

  it('covers every code the tender lanes know (locodes.ts) and the demo lanes', () => {
    for (const { code } of LOCODES) expect(codes, code).toContain(code);
    // The demo seed's origins, destinations and vias, and the landing globe's lanes.
    for (const code of ['CNPVG', 'USJFK', 'USORD', 'JPNRT', 'SEARN', 'CZPRG', 'DKCPH', 'PLWAW'])
      expect(codes, code).toContain(code);
  });

  it('is sorted, unique, and every row is a well-formed place', () => {
    expect([...codes].sort()).toEqual(codes);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      const p = portLocation(code)!;
      expect(code).toMatch(/^[A-Z]{2}[A-Z0-9]{3}$/);
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(p.lon)).toBeLessThanOrEqual(180);
      expect(p.name.length).toBeGreaterThan(1);
    }
  });
});
