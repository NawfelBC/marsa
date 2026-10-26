import { describe, expect, it } from 'vitest';
import { balanceText, lastShipmentText, listField, marginRuleText, matchesSearch } from './view';

// Customer figures in words (02 §2.13).

describe('customer view', () => {
  it('writes balances per currency and hides zeros', () => {
    const balances = [
      { currency: 'AED', openMinor: 1_240_000, overdueMinor: 0 },
      { currency: 'USD', openMinor: 120_000, overdueMinor: 120_000 },
    ];
    expect(balanceText(balances, 'openMinor')).toBe('AED 12,400 · USD 1,200');
    expect(balanceText(balances, 'overdueMinor')).toBe('USD 1,200');
    expect(balanceText([], 'openMinor')).toBeNull();
  });

  it('counts the last shipment in local days', () => {
    const now = new Date('2026-10-27T05:46:00Z');
    expect(lastShipmentText(null, now, 'Asia/Dubai')).toBeNull();
    expect(lastShipmentText(new Date('2026-10-27T04:00:00Z'), now, 'Asia/Dubai')).toBe('Today');
    expect(lastShipmentText(new Date('2026-10-26T19:30:00Z'), now, 'Asia/Dubai')).toBe('Yesterday');
    expect(lastShipmentText(new Date('2026-10-15T08:00:00Z'), now, 'Asia/Dubai')).toBe('12 days ago');
  });

  it('searches the display name, city and country, ignoring case and accents', () => {
    const c = { name: 'Gulf Steel Works LLC', city: 'Jebel Ali Free Zone', country: 'AE' };
    expect(matchesSearch(c, 'steel')).toBe(true);
    expect(matchesSearch(c, 'JEBEL')).toBe(true);
    expect(matchesSearch(c, undefined)).toBe(true);
    expect(matchesSearch({ name: 'Café Résidence', city: null, country: null }, 'cafe res')).toBe(true);
    expect(matchesSearch(c, 'pearl')).toBe(false);
  });

  it('describes margin rules', () => {
    const base = { mode: null, originCode: null, destinationCode: null, markupValue: 12, floorPercent: null };
    expect(marginRuleText({ ...base, scope: 'customer' })).toEqual({
      appliesTo: 'All their quotes',
      margin: '12%',
    });
    expect(marginRuleText({ ...base, scope: 'customer', mode: 'air', floorPercent: 10 })).toEqual({
      appliesTo: 'Air',
      margin: '12% · floor 10%',
    });
    expect(
      marginRuleText({ ...base, scope: 'lane', originCode: 'DXB', destinationCode: 'FRA' }).appliesTo,
    ).toBe('DXB → FRA');
  });

  it('reads list fields', () => {
    expect(listField(' a@x.ae, b@x.ae\nb@x.ae ,, ')).toEqual(['a@x.ae', 'b@x.ae']);
  });
});
