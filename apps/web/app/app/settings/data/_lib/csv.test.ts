import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('export CSV', () => {
  it('quotes what needs it, keeps dates and objects readable, and never writes a formula', () => {
    const csv = toCsv([
      { id: 'a', name: 'Al Majid, Trading', at: new Date('2026-10-27T05:42:00Z'), note: 'said "ok"' },
      { id: 'b', name: '=HYPERLINK("x")', details: { a: 1 }, at: null },
    ]);
    expect(csv.split('\r\n')).toEqual([
      'id,name,at,note,details',
      'a,"Al Majid, Trading",2026-10-27T05:42:00.000Z,"said ""ok""",',
      `b,"'=HYPERLINK(""x"")",,,"{""a"":1}"`,
      '',
    ]);
  });

  it('a cell starting with a tab or a carriage return is not a formula either', () => {
    expect(
      toCsv([{ a: '\t=1+1' }, { a: '\r=2' }])
        .split('\r\n')
        .slice(1, 3),
    ).toEqual([`'\t=1+1`, `"'\r=2"`]);
  });

  it('an empty table is a header-less empty file', () => expect(toCsv([])).toBe('\r\n'));
});
