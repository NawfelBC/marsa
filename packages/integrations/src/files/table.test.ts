import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { csvCells, csvDelimiter, headerRowIndex, readTables } from './table';

describe('tables from spreadsheets and CSV', () => {
  it('reads an xlsx sheet as text cells, with the rows’ numbers in the file', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Air Oct v3');
    sheet.addRow(['Air rates, October v3']);
    sheet.addRow(['Origin', 'Destination', '+300']);
    sheet.addRow([]);
    sheet.addRow(['DXB', 'FRA', 9.2]);
    const r = await readTables(new Uint8Array(await book.xlsx.writeBuffer()), 'air.xlsx');
    expect(r.ok && r.value).toEqual([
      {
        name: 'Air Oct v3',
        rows: [['Air rates, October v3'], ['Origin', 'Destination', '+300'], ['DXB', 'FRA', '9.2']],
        rowNumbers: [1, 2, 4],
        delimiter: null,
        truncated: false,
      },
    ]);
    expect(headerRowIndex(r.ok ? r.value[0]!.rows : [])).toBe(1);
  });

  it('reads CSV with quotes; one delimiter per file', async () => {
    expect(csvCells('"Jebel Ali, UAE",Riyadh,"say ""hi""",4800')).toEqual([
      'Jebel Ali, UAE',
      'Riyadh',
      'say "hi"',
      '4800',
    ]);
    expect(csvDelimiter('Origin;Destination;-45;+45')).toBe(';');
    expect(csvDelimiter('Origin\tDestination\t+45')).toBe('\t');
    expect(csvDelimiter('"A;B",Destination,+45')).toBe(',');
    // A semicolon file keeps its decimal commas inside the cells.
    const semi = await readTables(
      new TextEncoder().encode('Origin;Destination;+45\nAEDXB;DEFRA;9,20\n'),
      'eu.csv',
    );
    expect(semi.ok && semi.value[0]).toMatchObject({
      rows: [
        ['Origin', 'Destination', '+45'],
        ['AEDXB', 'DEFRA', '9,20'],
      ],
      delimiter: ';',
    });
    const r = await readTables(new TextEncoder().encode('﻿Origin,Destination\n\nJEA,RUH\n\n'), 'trucks.csv');
    expect(r.ok && r.value[0]).toMatchObject({
      rows: [
        ['Origin', 'Destination'],
        ['JEA', 'RUH'],
      ],
      rowNumbers: [1, 3],
    });
  });

  it('says when the sheet was cut at the row limit', async () => {
    const r = await readTables(new TextEncoder().encode('A\n1\n2\n3\n'), 'many.csv', 2);
    expect(r.ok && r.value[0]!.truncated).toBe(true);
  });

  it('the header row is the one with words, not a data row with an extra remark', () => {
    expect(
      headerRowIndex([
        ['Air rates'],
        ['Origin', 'Destination', '+45'],
        ['DXB', 'FRA', '12.40', 'call first'],
      ]),
    ).toBe(1);
  });

  it('a damaged file says so', async () => {
    const r = await readTables(new Uint8Array([1, 2, 3]), 'broken.xlsx');
    expect(r.ok).toBe(false);
  });
});
