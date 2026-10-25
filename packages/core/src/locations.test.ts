import { describe, expect, it } from 'vitest';
import { laneDirection, resolveLocation } from './locations';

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
