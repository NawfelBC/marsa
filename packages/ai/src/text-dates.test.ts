import { describe, expect, it } from 'vitest';
import { normalizeTextDates, shiftTextDates } from './text-dates';

const anchor = new Date('2026-10-27T05:46:00Z');
const later = new Date('2026-11-26T05:46:00Z');

describe('dates written for people (D21)', () => {
  it('hash the same when every date moved with the anchor', () => {
    const before = 'arrives in Jebel Ali on Thursday 29 October; valid until Sat 31 Oct; ready Tue 27 Oct';
    const after = 'arrives in Jebel Ali on Saturday 28 November; valid until Mon 30 Nov; ready Thu 26 Nov';
    expect(normalizeTextDates(before, anchor)).toBe(normalizeTextDates(after, later));
    expect(normalizeTextDates(before, anchor)).toBe(
      'arrives in Jebel Ali on {{day+2}}; valid until {{day+4}}; ready {{day+0}}',
    );
  });

  it('a bare weekday hashes as a placeholder; years are resolved near the anchor', () => {
    expect(normalizeTextDates('the ship arrives Thursday', anchor)).toBe('the ship arrives {{weekday}}');
    expect(normalizeTextDates('due 2 January', new Date('2026-12-30T05:00:00Z'))).toBe('due {{day+3}}');
    expect(normalizeTextDates('issued 8 September 2026', anchor)).toBe('issued {{day-49}}');
  });

  it('moves the dates of a draft, keeping each style', () => {
    expect(shiftTextDates('Valid until Sat 31 Oct. Ready Thursday, 29 October 2026.', 30, anchor)).toBe(
      'Valid until Mon 30 Nov. Ready Saturday, 28 November 2026.',
    );
    expect(shiftTextDates('Office hours Monday to Friday; 3 pallets', 30, anchor)).toBe(
      'Office hours Monday to Friday; 3 pallets',
    );
    expect(shiftTextDates('on 29 Oct', 0, anchor)).toBe('on 29 Oct');
    expect(shiftTextDates('by 31 June', 1, anchor)).toBe('by 31 June');
  });
});
