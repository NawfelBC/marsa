import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { csvCells, headerRowIndex, readTables } from './table';

describe('tables from spreadsheets and CSV', () => {
  it('reads an xlsx sheet as text cells', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Air Oct v3');
    sheet.addRow(['Air rates, October v3']);
    sheet.addRow(['Origin', 'Destination', '+300']);
    sheet.addRow(['DXB', 'FRA', 9.2]);
    const r = await readTables(new Uint8Array(await book.xlsx.writeBuffer()), 'air.xlsx');
    expect(r.ok && r.value).toEqual([
      {
        name: 'Air Oct v3',
        rows: [['Air rates, October v3'], ['Origin', 'Destination', '+300'], ['DXB', 'FRA', '9.2']],
      },
    ]);
    expect(headerRowIndex(r.ok ? r.value[0]!.rows : [])).toBe(1);
  });

  it('reads CSV with quotes, commas and semicolons', async () => {
    expect(csvCells('"Jebel Ali, UAE",Riyadh,"say ""hi""";4800')).toEqual([
      'Jebel Ali, UAE',
      'Riyadh',
      'say "hi"',
      '4800',
    ]);
    const r = await readTables(new TextEncoder().encode('﻿Origin,Destination\nJEA,RUH\n\n'), 'trucks.csv');
    expect(r.ok && r.value[0]!.rows).toEqual([
      ['Origin', 'Destination'],
      ['JEA', 'RUH'],
    ]);
  });

  it('a damaged file says so', async () => {
    const r = await readTables(new Uint8Array([1, 2, 3]), 'broken.xlsx');
    expect(r.ok).toBe(false);
  });
});
