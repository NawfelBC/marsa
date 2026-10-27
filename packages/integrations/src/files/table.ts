import { err, ok, type Result } from '@marsa/core/result';
import ExcelJS from 'exceljs';
import { checkOfficeZip } from './zip-guard';

// Tables from a spreadsheet or a CSV (02 §2.11.2 step 2): every visible sheet's rows as text cells, the
// way a person reads them, for the rate sheet import's mapping grid and parser.

export interface Table {
  name: string;
  rows: string[][];
  /** Each row's number in the file (1-based), so errors point at the row a person sees. */
  rowNumbers: number[];
  /** The CSV delimiter (a semicolon file writes decimals with a comma); null for spreadsheets. */
  delimiter: ',' | ';' | '\t' | null;
  /** More rows than were read. */
  truncated: boolean;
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

/** The delimiter of a CSV from its first line: the one used most outside quotes (a comma when none). */
export function csvDelimiter(line: string): ',' | ';' | '\t' {
  const count = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in count) count[ch as keyof typeof count]++;
  }
  return count[';'] > count[','] && count[';'] >= count['\t'] ? ';' : count['\t'] > count[','] ? '\t' : ',';
}

/** One CSV line into cells: quoted fields with the delimiter inside and doubled quotes. */
export function csvCells(line: string, delimiter: ',' | ';' | '\t' = ','): string[] {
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
    else if (ch === delimiter) {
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
    const lines = text
      .split(/\r?\n/)
      .map((line, i) => ({ line, number: i + 1 }))
      .filter((l) => l.line.trim() !== '');
    const delimiter = csvDelimiter(lines[0]?.line ?? '');
    const kept = lines.slice(0, maxRows);
    return kept.length
      ? ok([
          {
            name: filename,
            rows: kept.map((l) => csvCells(l.line, delimiter)),
            rowNumbers: kept.map((l) => l.number),
            delimiter,
            truncated: lines.length > maxRows,
          },
        ])
      : err({ message: 'The file has no rows' });
  }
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
  const tables: Table[] = [];
  book.eachSheet((sheet) => {
    if (sheet.state !== 'visible') return;
    const rows: string[][] = [];
    const rowNumbers: number[] = [];
    let truncated = false;
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= maxRows) {
        truncated = true;
        return;
      }
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(values.map((v) => cellText(v as ExcelJS.CellValue)));
      rowNumbers.push(row.number);
    });
    if (rows.length) tables.push({ name: sheet.name, rows, rowNumbers, delimiter: null, truncated });
  });
  return tables.length ? ok(tables) : err({ message: 'The spreadsheet has no data' });
}

/**
 * The header row: of the first rows, the one with the most filled cells that are words, not numbers
 * (titles above it are skipped, and a data row with an extra remark does not win).
 */
export function headerRowIndex(rows: string[][], look = 30): number {
  let best = 0;
  let bestCount = -1;
  rows.slice(0, look).forEach((r, i) => {
    // Plain numbers are data; "+45" and "-45" are weight-break headings.
    const filled = r.filter((c) => c.trim() !== '' && !/^\d[\d.,\s]*$/.test(c.trim())).length;
    if (filled > bestCount) {
      best = i;
      bestCount = filled;
    }
  });
  return best;
}
