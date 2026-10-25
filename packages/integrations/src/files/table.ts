import { err, ok, type Result } from '@marsa/core/result';
import ExcelJS from 'exceljs';

// Tables from a spreadsheet or a CSV (02 §2.11.2 step 2): every visible sheet's rows as text cells, the
// way a person reads them, for the rate sheet import's mapping grid and parser.

export interface Table {
  name: string;
  rows: string[][];
}

/** A cell as the text a person sees (dates as ISO, formulas as their result). */
export const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return '';
  }
  return String(v).replace(/\s+/g, ' ').trim();
};

/** One CSV line into cells: quoted fields with commas and doubled quotes. */
export function csvCells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === ';' || ch === '\t') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export async function readTables(
  bytes: Uint8Array,
  filename: string,
  maxRows = 5_000,
): Promise<Result<Table[], { message: string }>> {
  if (/\.csv$/i.test(filename) || /\.txt$/i.test(filename)) {
    const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    const rows = text
      .split(/\r?\n/)
      .filter((l) => l.trim() !== '')
      .slice(0, maxRows)
      .map(csvCells);
    return rows.length ? ok([{ name: filename, rows }]) : err({ message: 'The file has no rows' });
  }
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    return err({ message: 'The spreadsheet is damaged or not an .xlsx file' });
  }
  const tables: Table[] = [];
  book.eachSheet((sheet) => {
    if (sheet.state !== 'visible') return;
    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= maxRows) return;
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(values.map((v) => cellText(v as ExcelJS.CellValue)));
    });
    if (rows.length) tables.push({ name: sheet.name, rows });
  });
  return tables.length ? ok(tables) : err({ message: 'The spreadsheet has no data' });
}

/** The header row: the first of the first rows with the most filled cells (titles above it are skipped). */
export function headerRowIndex(rows: string[][], look = 30): number {
  let best = 0;
  let bestCount = -1;
  rows.slice(0, look).forEach((r, i) => {
    const filled = r.filter((c) => c.trim() !== '').length;
    if (filled > bestCount) {
      best = i;
      bestCount = filled;
    }
  });
  return best;
}
