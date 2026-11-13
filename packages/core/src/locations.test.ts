import { describe, expect, it } from 'vitest';
import { laneDirection, resolveLocation, routesIn } from './locations';

describe('resolveLocation (02 §3.6 step 2)', () => {
  it.each([
    ['DXB', 'air', 'AEDXB'],
    ['Dubai', 'air', 'AEDXB'],
    ['Dubai', 'sea_fcl', 'AEJEA'],
    ['Dubai', 'road', 'AEDXB'],
    ['Jebel Ali', 'road', 'AEJEA'],
    ['Frankfurt', 'air', 'DEFRA'],
    ['Frankfurt, Germany', 'air', 'DEFRA'],
    ['FRA', 'air', 'DEFRA'],
    ['Nairobi door', 'air', 'KENBO'],
    ['Nairobi', 'sea_fcl', 'KEMBA'],
    ['Shanghai', 'sea_fcl', 'CNSHA'],
    ['Shanghai', 'air', 'CNPVG'],
    ['Qingdao', 'sea_fcl', 'CNTAO'],
    ['Santos', 'sea_fcl', 'BRSSZ'],
    ['Riyadh', 'road', 'SARUH'],
    ['دبي', 'air', 'AEDXB'],
    ['جبل علي', 'sea_fcl', 'AEJEA'],
    ['القاهرة', 'air', 'EGCAI'],
    ['AEJEA', 'sea_lcl', 'AEJEA'],
    // Not on the pricing list but in the UN/LOCODE table, by its exact name, of the right kind of place.
    ['Chennai', 'sea_fcl', 'INMAA'],
    ['Shuwaikh', 'sea_fcl', 'KWSWK'],
    ['Shuwaikh port', 'sea_fcl', 'KWSWK'],
    // B282: districts and free zones are priced from their city's airport or port.
    ['Al Quoz', 'sea_lcl', 'AEJEA'],
    ['Al Quoz', 'air', 'AEDXB'],
    ['Al Quoz', 'road', 'AEDXB'],
    ['Dubai Investment Park', 'sea_fcl', 'AEJEA'],
    ['JAFZA', 'road', 'AEJEA'],
    ['our shop in Deira', 'air', 'AEDXB'],
    ['Mussafah', 'sea_lcl', 'AEKHL'],
    ['Abu Dhabi (Mussafah)', 'air', 'AEAUH'],
    ['SAIF Zone', 'air', 'AESHJ'],
    ['Atlantis', 'air', null],
    ['', 'air', null],
  ] as const)('%s by %s → %s', (text, mode, code) => {
    expect(resolveLocation(text, mode)).toBe(code);
  });

  it('a lane from the UAE is an export, into it an import', () => {
    expect(laneDirection('AEDXB', 'DEFRA')).toBe('export');
    expect(laneDirection('CNSHA', 'AEJEA')).toBe('import');
    expect(laneDirection('AEJEA', 'AEDXB')).toBe('export');
    expect(laneDirection('CNSHA', 'DEHAM')).toBe('cross_trade');
    expect(laneDirection(null, null)).toBe('cross_trade');
  });
});

describe('routesIn (02 §3.6 edge case 7: several routes in one email)', () => {
  it.each([
    ['Please quote air DXB to Frankfurt, 3 pallets', 'air', [['AEDXB', 'DEFRA']]],
    [
      'Air DXB to Frankfurt and DXB to Riyadh, 200 kg each',
      'air',
      [
        ['AEDXB', 'DEFRA'],
        ['AEDXB', 'SARUH'],
      ],
    ],
    [
      'Rates Dubai to Frankfurt and Riyadh please',
      'air',
      [
        ['AEDXB', 'DEFRA'],
        ['AEDXB', 'SARUH'],
      ],
    ],
    [
      'DXB → FRA, DXB → LHR',
      'air',
      [
        ['AEDXB', 'DEFRA'],
        ['AEDXB', 'GBLHR'],
      ],
    ],
    // A city named without a route is no route.
    ['DXB to Frankfurt. Our office in London will collect the documents.', 'air', [['AEDXB', 'DEFRA']]],
  ] as const)('%s', (text, mode, routes) =>
    expect(routesIn(text, mode).map((r) => [r.origin, r.destination])).toEqual(routes),
  );
});
