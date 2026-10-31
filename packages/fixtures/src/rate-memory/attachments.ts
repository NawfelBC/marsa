import ExcelJS from 'exceljs';
import { unzipSync, zipSync } from 'fflate';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Attachments of the rate-memory fixtures (M14): a forwarder's PDF quotation and a partner's or carrier's
// Excel rate sheet. Plain text layers, so the attachment reader gets the same words the email shows.

const FIXED = new Date('2026-10-01T00:00:00Z');

/** A one-page PDF quotation: a title and lines of text (Latin script only: Helvetica). */
export async function quotationPdf(title: string, lines: string[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(FIXED);
  pdf.setModificationDate(FIXED);
  pdf.setProducer('Kanzara Cargo');
  pdf.setCreator('Kanzara Cargo');
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText(title, { x: 50, y: 780, size: 16, font: bold });
  lines.forEach((line, i) => page.drawText(line, { x: 50, y: 740 - i * 18, size: 11, font }));
  return pdf.save({ useObjectStreams: false });
}

/** An Excel rate sheet: optional lines above the table (carrier, currency), a header row and rows. */
export async function rateSheetXlsx(input: {
  sheetName: string;
  preamble: string[];
  header: string[];
  rows: Array<Array<string | number>>;
}): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Rates desk';
  wb.created = FIXED;
  wb.modified = FIXED;
  const ws = wb.addWorksheet(input.sheetName);
  for (const line of input.preamble) ws.addRow([line]);
  if (input.preamble.length) ws.addRow([]);
  ws.addRow(input.header).font = { bold: true };
  for (const row of input.rows) ws.addRow(row);
  // exceljs stamps each part with the time of writing: re-packed with a fixed time, the same sheet is the
  // same bytes (recordings are keyed by what the attachment reader sees, its size included).
  const parts = unzipSync(new Uint8Array(await wb.xlsx.writeBuffer()));
  const fixed: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const name of Object.keys(parts).sort()) fixed[name] = [parts[name]!, { mtime: FIXED }];
  return zipSync(fixed, { level: 6 });
}

/** The text an attachment reader gets from a rate sheet: one line per row, cells joined by tabs. */
export function rateSheetText(input: {
  preamble: string[];
  header: string[];
  rows: Array<Array<string | number>>;
}) {
  return [...input.preamble, '', input.header.join('\t'), ...input.rows.map((r) => r.join('\t'))].join('\n');
}
