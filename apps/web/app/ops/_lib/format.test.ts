import { describe, expect, it } from 'vitest';
import { opsShort } from './format';

describe('opsShort', () => {
  const now = new Date('2026-10-27T05:46:00Z'); // 09:46 in Dubai
  it('says the time alone today, in Dubai', () => {
    expect(opsShort(new Date('2026-10-27T05:41:00Z'), now)).toBe('09:41');
    // 20:30 UTC on the 26th is already the 27th in Dubai.
    expect(opsShort(new Date('2026-10-26T20:30:00Z'), now)).toBe('00:30');
  });
  it('adds the day before today', () => {
    expect(opsShort(new Date('2026-10-26T19:59:00Z'), now)).toBe('26 Oct, 23:59');
  });
  it('a dash when there is no time', () => {
    expect(opsShort(null, now)).toBe('—');
  });
});
