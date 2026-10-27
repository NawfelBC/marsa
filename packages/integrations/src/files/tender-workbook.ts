import { err, ok, type Result } from '@marsa/core/result';
import ExcelJS from 'exceljs';
import { cellText } from './table';
import { checkOfficeZip } from './zip-guard';

// A customer's tender workbook (02 §3.12 steps 1 and 6): read as a person sees it (hidden rows left
// out, hidden columns blank, merged cells carrying their value, formulas as their result), and written
// back as a copy with the prices filled in, the template's formats and formulas untouched, a "Marsa
// notes" column and a summary sheet.

export interface TenderSheet {
  name: string;
  /** Visible rows only, every cell as text; a hidden column's cells are blank. */
  rows: string[][];
  /** Each row's number in the sheet (1-based), for writing back. */
  rowNumbers: number[];
  hiddenColumns: number[];
  /** "row:column" (1-based row, 0-based column) of cells holding a formula: never overwritten. */
  formulaCells: string[];
}

const MAX_ROWS = 20_000;

export async function readTenderWorkbook(
  bytes: Uint8Array,
  filename: string,
): Promise<Result<TenderSheet[], { message: string }>> {
  if (/\.xls$/i.test(filename))
    return err({
      message: 'This is an old Excel file (.xls): save it as .xlsx in Excel and upload it again',
    });
  // Refused before exceljs unpacks it all in memory (B122).
  const guard = checkOfficeZip(bytes);
  if (!guard.ok)
    return err({
      message:
        guard.error.reason === 'too_large'
          ? guard.error.message
          : 'The spreadsheet is damaged or not an .xlsx file',
    });
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    return err({ message: 'The spreadsheet is damaged or not an .xlsx file' });
  }
  const sheets: TenderSheet[] = [];
  book.eachSheet((sheet) => {
    if (sheet.state !== 'visible') return;
    const width = sheet.columnCount;
    const hiddenColumns: number[] = [];
    for (let c = 1; c <= width; c++) if (sheet.getColumn(c).hidden) hiddenColumns.push(c - 1);
    const rows: string[][] = [];
    const rowNumbers: number[] = [];
    const formulaCells: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (row.hidden || rows.length >= MAX_ROWS) return;
      const cells: string[] = [];
      for (let c = 1; c <= width; c++) {
        const cell = row.getCell(c);
        if (cell.formula) formulaCells.push(`${row.number}:${c - 1}`);
        cells.push(hiddenColumns.includes(c - 1) ? '' : cellText(cell.value));
      }
      while (cells.length && cells[cells.length - 1] === '') cells.pop();
      if (cells.some((v) => v !== '')) {
        rows.push(cells);
        rowNumbers.push(row.number);
      }
    });
    if (rows.length) sheets.push({ name: sheet.name, rows, rowNumbers, hiddenColumns, formulaCells });
  });
  return sheets.length ? ok(sheets) : err({ message: 'The spreadsheet has no data' });
}

/** What `tender.map_columns` sees (06 §10): the first 25 rows of each sheet, cells cut to 60 characters. */
export function mappingInput(sheets: TenderSheet[]): Array<{ name: string; rows: string[][] }> {
  return sheets.slice(0, 10).map((s) => ({
    name: s.name,
    rows: s.rows.slice(0, 25).map((r) => r.map((c) => c.slice(0, 60))),
  }));
}

export interface TenderOutput {
  sheet: string;
  /** The header row's number in the sheet (1-based): the notes column's title goes there. */
  headerRowNumber: number;
  fills: Array<{ row: number; column: number; value: number | string }>;
  notes: Array<{ row: number; text: string }>;
  summary: Array<[string, string | number]>;
}

/**
 * The filled copy (02 §3.12 step 6). A cell with a formula is never overwritten (it is reported back);
 * a filled cell keeps its format. Writing the same output twice gives the same workbook.
 */
export async function writeTenderOutput(
  original: Uint8Array,
  output: TenderOutput,
): Promise<Result<{ bytes: Uint8Array; skippedFormulaCells: number }, { message: string }>> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(original as unknown as ArrayBuffer);
  } catch {
    return err({ message: 'The original tender file could not be read' });
  }
  const sheet = book.getWorksheet(output.sheet);
  if (!sheet) return err({ message: `The sheet ${output.sheet} is no longer in the file` });
  let skipped = 0;
  for (const f of output.fills) {
    const cell = sheet.getRow(f.row).getCell(f.column + 1);
    if (cell.formula) {
      skipped++;
      continue;
    }
    cell.value = f.value;
  }
  // The notes column: right of the last column the header row uses, titled like its neighbour.
  const header = sheet.getRow(output.headerRowNumber);
  let last = 0;
  header.eachCell({ includeEmpty: false }, (_c, n) => (last = Math.max(last, n)));
  const notesColumn = Math.max(last, sheet.columnCount) + 1;
  const title = header.getCell(notesColumn);
  title.value = 'Marsa notes';
  if (last > 0) title.style = { ...header.getCell(last).style };
  sheet.getColumn(notesColumn).width = 48;
  for (const n of output.notes) sheet.getRow(n.row).getCell(notesColumn).value = n.text;

  const existing = book.getWorksheet('Marsa summary');
  if (existing) book.removeWorksheet(existing.id);
  const summary = book.addWorksheet('Marsa summary');
  summary.getColumn(1).width = 34;
  summary.getColumn(2).width = 24;
  for (const [label, value] of output.summary) {
    const row = summary.addRow([label, value]);
    row.getCell(1).font = { bold: true };
  }
  const buffer = await book.xlsx.writeBuffer();
  return ok({ bytes: new Uint8Array(buffer as ArrayBuffer), skippedFormulaCells: skipped });
}
