import { describe, expect, it } from 'vitest';
import { portCode, portKey } from './ports';

describe('portCode', () => {
  it.each([
    ['Jebel Ali, United Arab Emirates', 'AEJEA'],
    ['JABAL ALI', 'AEJEA'],
    ['JEA', 'AEJEA'],
    ['Port of Jebel Ali', 'AEJEA'],
    ['AEJEA', 'AEJEA'],
    ['Mundra, India', 'INMUN'],
    ['NHAVA SHEVA (JNPT)', 'INNSA'],
    ['JNPT', 'INNSA'],
    ['Ningbo Zhoushan', 'CNNGB'],
    ['Atlantis', null],
    ['', null],
    [null, null],
  ])('%s → %s', (name, code) => {
    expect(portCode(name)).toBe(code);
  });
});

describe('portKey', () => {
  it('falls back to the normalised city name for unknown ports', () => {
    expect(portKey('Atlantis, Ocean')).toBe('atlantis');
    expect(portKey('ATLANTIS')).toBe(portKey('Atlantis, Ocean'));
    expect(portKey('Jebel Ali')).toBe('AEJEA');
  });
});
