import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { mappingInput, readTenderWorkbook, writeTenderOutput } from './tender-workbook';

// The tender workbook (02 §3.12 edge cases): hidden rows and columns ignored, merged title cells,
// formulas preserved, formats kept on the filled cells, a notes column and a summary sheet.

async function template(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet('Sea FCL');
  ws.addRow(['Al Fajr Building Materials — Sea freight tender 2027']);
  ws.mergeCells('A1:F1');
  ws.addRow([]);
  ws.addRow(['POL', 'POD', 'Internal', 'Container', 'Rate USD', 'Annual cost']);
  ws.getRow(3).eachCell((c) => {
    c.font = { bold: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
  });
  ws.addRow(['Shanghai', 'Jebel Ali', 'X1', "40'HC", null, { formula: 'E4*10' }]);
  ws.addRow(['Ningbo', 'JEA', 'X2', "20'", null, { formula: 'E5*4' }]);
  ws.addRow(['Hidden lane', 'Jebel Ali', 'X3', "20'", null, null]);
  ws.getRow(6).hidden = true;
  ws.getColumn(3).hidden = true;
  ws.getCell('E4').numFmt = '#,##0.00';
  ws.getCell('E4').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEEFF' } };
  return new Uint8Array((await book.xlsx.writeBuffer()) as ArrayBuffer);
}

describe('reading a tender workbook', () => {
  it('leaves hidden rows out, blanks hidden columns and notes formula cells', async () => {
    const read = await readTenderWorkbook(await template(), 'tender.xlsx');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const [sheet] = read.value;
    expect(sheet!.name).toBe('Sea FCL');
    expect(sheet!.rowNumbers).toEqual([1, 3, 4, 5]);
    expect(sheet!.hiddenColumns).toEqual([2]);
    expect(sheet!.rows[1]).toEqual(['POL', 'POD', '', 'Container', 'Rate USD', 'Annual cost']);
    expect(sheet!.rows[2]!.slice(0, 4)).toEqual(['Shanghai', 'Jebel Ali', '', "40'HC"]);
    expect(sheet!.formulaCells).toEqual(['4:5', '5:5']);
    // The merged title carries its text.
    expect(sheet!.rows[0]![0]).toContain('Sea freight tender');
    expect(mappingInput(read.value)[0]!.rows[0]![0]!.length).toBeLessThanOrEqual(60);
  });

  it('refuses an old .xls file and a damaged one', async () => {
    expect(await readTenderWorkbook(new Uint8Array([1, 2]), 'old.xls')).toMatchObject({ ok: false });
    expect(await readTenderWorkbook(new Uint8Array([1, 2]), 'broken.xlsx')).toEqual({
      ok: false,
      error: { message: 'The spreadsheet is damaged or not an .xlsx file' },
    });
  });
});

describe('writing the filled copy', () => {
  it('fills prices keeping formats, never overwrites a formula, adds notes and a summary', async () => {
    const original = await template();
    const output = {
      sheet: 'Sea FCL',
      headerRowNumber: 3,
      fills: [
        { row: 4, column: 4, value: 2303 },
        { row: 5, column: 4, value: 1391 },
        { row: 4, column: 5, value: 999 },
      ],
      notes: [{ row: 4, text: 'MSC, valid to 2 Nov 2026' }],
      summary: [
        ['Lanes', 2],
        ['Priced', 2],
      ] as Array<[string, string | number]>,
    };
    const written = await writeTenderOutput(original, output);
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(written.value.skippedFormulaCells).toBe(1);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(written.value.bytes as unknown as ArrayBuffer);
    const ws = book.getWorksheet('Sea FCL')!;
    expect(ws.getCell('E4').value).toBe(2303);
    expect(ws.getCell('E4').numFmt).toBe('#,##0.00');
    expect(ws.getCell('E4').fill).toMatchObject({ fgColor: { argb: 'FFDDEEFF' } });
    expect(ws.getCell('F4').formula).toBe('E4*10');
    expect(ws.getColumn(3).hidden).toBe(true);
    expect(ws.getRow(6).hidden).toBe(true);
    expect(ws.getCell('A1').isMerged).toBe(true);
    expect(ws.getCell('G3').value).toBe('Marsa notes');
    expect(ws.getCell('G3').font).toMatchObject({ bold: true });
    expect(ws.getCell('G4').value).toBe('MSC, valid to 2 Nov 2026');
    const summary = book.getWorksheet('Marsa summary')!;
    expect(summary.getCell('A1').value).toBe('Lanes');
    expect(summary.getCell('B2').value).toBe(2);

    // Written again from its own output: still one summary sheet and one notes column.
    const again = await writeTenderOutput(written.value.bytes, output);
    const book2 = new ExcelJS.Workbook();
    await book2.xlsx.load((again.ok ? again.value.bytes : new Uint8Array()) as unknown as ArrayBuffer);
    expect(book2.worksheets.filter((w) => w.name === 'Marsa summary')).toHaveLength(1);
  });
});
