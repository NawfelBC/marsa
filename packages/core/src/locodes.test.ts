import { describe, expect, it } from 'vitest';
import { countryIn, LOCODES, locodeCandidates } from './locodes';

// The bundled table and candidate lookup for tender lanes (06 §10 tender.normalize_locations).

const first = (text: string, options = {}) => locodeCandidates(text, options)[0]?.code ?? null;

describe('LOCODE table', () => {
  it('codes are unique, five letters, starting with their country', () => {
    const codes = LOCODES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const l of LOCODES) expect(l.code).toMatch(new RegExp(`^${l.country}[A-Z0-9]{3}$`));
    expect(LOCODES.length).toBeGreaterThan(150);
  });
});

describe('candidates', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['AEJEA', {}, 'AEJEA'],
    ['Jebel Ali', {}, 'AEJEA'],
    ['Port of Jebel Ali, Dubai', {}, 'AEJEA'],
    ['Jabel Ali', {}, 'AEJEA'],
    ['Nhava Seva', {}, 'INNSA'],
    ['JNPT', {}, 'INNSA'],
    ['Shanghai, China', {}, 'CNSHA'],
    ['Antwerpen', {}, 'BEANR'],
    ['Frankfurt am Main', { mode: 'air' }, 'DEFRA'],
    ['Riyadh KSA', {}, 'SARUH'],
    ['Chattogram', {}, 'BDCGP'],
    ['Ho Chi Minh', {}, 'VNSGN'],
    ['الدمام', {}, 'SADMM'],
  ])('%s → %s', (text, options, code) => {
    expect(first(text, options)).toBe(code);
  });

  it('at most five, and nothing for words that are no place', () => {
    expect(locodeCandidates('Sa', {}).length).toBeLessThanOrEqual(5);
    expect(locodeCandidates('zzzzqqq')).toEqual([]);
    expect(locodeCandidates('   ')).toEqual([]);
  });

  it('a country in the text or the hint ranks its places first', () => {
    expect(countryIn('Mombasa, Kenya')).toBe('KE');
    expect(countryIn('Somewhere')).toBeNull();
    expect(first('Salalah', { countryHint: 'OM' })).toBe('OMSLL');
  });

  it('the mode prefers the right kind of place', () => {
    expect(first('Dubai', { mode: 'air' })).toBe('AEDXB');
  });
});
