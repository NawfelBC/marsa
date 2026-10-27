import { err, ok, type Result } from '@marsa/core/result';
import ExcelJS from 'exceljs';
import { cellText } from './table';
import mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { extractText, getDocumentProxy } from 'unpdf';
import { checkOfficeZip } from './zip-guard';

// File preprocessing for documents (02 §3.2 step 1): the type is read from the content, not the name;
// PDFs are counted and their text layer read (for the evidence quote check, 06 §8.2); images go to the
// model as images; TIFF scans (faxes, office scanners), which the model cannot read, become a PNG or, with
// several pages, a PDF of them; Excel packing lists become a table in text (edge case 15) and Word files
// plain text.
// Limits and unreadable files fail with a reason a person can act on.

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_PAGES = 60;
/** A page with fewer characters than this has no usable text layer (a scan). */
const MIN_TEXT_CHARS = 40;
const MAX_TABLE_ROWS = 2_000;

export type FileKind = 'pdf' | 'image' | 'spreadsheet' | 'word';

export interface PreparedFile {
  kind: FileKind;
  /** The type read from the content. */
  mimeType: string;
  pageCount: number;
  /** What the model reads: the file itself, or the table or text made from it. */
  ai: { mimeType: string; bytes: Uint8Array };
  /** Text per page when the file has a text layer; null for scans and images (quote check skipped). */
  pageTexts: string[] | null;
}

export type PreprocessFailure =
  | { reason: 'too_large'; message: string }
  | { reason: 'too_many_pages'; message: string }
  | { reason: 'encrypted'; message: string }
  | { reason: 'corrupt'; message: string }
  | { reason: 'unsupported'; message: string }
  | { reason: 'empty'; message: string };

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** The MIME type from the first bytes (and, for Office zips, the part names inside). */
export function sniffMime(bytes: Uint8Array): string | null {
  if (ascii(bytes, 0, 1024).includes('%PDF-')) return 'application/pdf';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
  }
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]))
    return 'image/tiff';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    // Zip: part names are stored in plain text in the local headers.
    const head = ascii(bytes, 0, Math.min(bytes.length, 64 * 1024));
    if (head.includes('xl/')) return XLSX;
    if (head.includes('word/')) return DOCX;
    return 'application/zip';
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return 'application/x-ole-storage';
  return null;
}

const fail = (reason: PreprocessFailure['reason'], message: string): Result<never, PreprocessFailure> =>
  err({ reason, message } as PreprocessFailure);

export async function preprocessFile(bytes: Uint8Array): Promise<Result<PreparedFile, PreprocessFailure>> {
  if (bytes.length === 0) return fail('empty', 'The file is empty');
  if (bytes.length > MAX_FILE_BYTES) {
    return fail('too_large', `The file is ${(bytes.length / 1024 / 1024).toFixed(1)} MB; the limit is 25 MB`);
  }
  const mime = sniffMime(bytes);
  switch (mime) {
    case 'application/pdf':
      return preparePdf(bytes);
    case 'image/png':
    case 'image/jpeg':
    case 'image/webp':
    case 'image/heic':
      return ok({
        kind: 'image',
        mimeType: mime,
        pageCount: 1,
        ai: { mimeType: mime, bytes },
        pageTexts: null,
      });
    case 'image/tiff':
      return prepareTiff(bytes);
    case XLSX:
      return prepareSpreadsheet(bytes);
    case DOCX:
      return prepareWord(bytes);
    case 'application/x-ole-storage':
      return fail(
        'unsupported',
        'Old Office formats (.xls, .doc) cannot be read; ask for PDF or a newer Office file',
      );
    default:
      return fail('unsupported', 'This file type cannot be read as a document');
  }
}

async function prepareTiff(bytes: Uint8Array): Promise<Result<PreparedFile, PreprocessFailure>> {
  let pages: number;
  try {
    pages = (await sharp(bytes).metadata()).pages ?? 1;
  } catch {
    return fail('corrupt', 'The TIFF file is damaged and cannot be opened');
  }
  if (pages > MAX_PAGES) {
    return fail('too_many_pages', `The file has ${pages} pages; the limit is ${MAX_PAGES}`);
  }
  try {
    const png = (page: number) => sharp(bytes, { page }).png().toBuffer();
    if (pages === 1) {
      return ok({
        kind: 'image',
        mimeType: 'image/tiff',
        pageCount: 1,
        ai: { mimeType: 'image/png', bytes: new Uint8Array(await png(0)) },
        pageTexts: null,
      });
    }
    const pdf = await PDFDocument.create();
    for (let page = 0; page < pages; page++) {
      const image = await pdf.embedPng(await png(page));
      pdf.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0 });
    }
    return ok({
      kind: 'pdf',
      mimeType: 'image/tiff',
      pageCount: pages,
      ai: { mimeType: 'application/pdf', bytes: await pdf.save() },
      pageTexts: null,
    });
  } catch {
    return fail('corrupt', 'The TIFF file is damaged and cannot be opened');
  }
}

async function preparePdf(bytes: Uint8Array): Promise<Result<PreparedFile, PreprocessFailure>> {
  let pageCount: number;
  try {
    pageCount = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  } catch (e) {
    const name = e instanceof Error ? e.constructor.name : '';
    if (name !== 'EncryptedPDFError' && !/encrypt/i.test(String(e))) {
      return fail('corrupt', 'The PDF is damaged and cannot be opened');
    }
    // Carriers often restrict printing or copying without a password to open: such a file opens and is
    // read. Only a file that needs a password to open is refused.
    try {
      pageCount = (await getDocumentProxy(new Uint8Array(bytes))).numPages;
    } catch {
      return fail('encrypted', 'The PDF is password-protected');
    }
  }
  if (pageCount === 0) return fail('empty', 'The PDF has no pages');
  if (pageCount > MAX_PAGES)
    return fail('too_many_pages', `The PDF has ${pageCount} pages; the limit is ${MAX_PAGES}`);
  return ok({
    kind: 'pdf',
    mimeType: 'application/pdf',
    pageCount,
    ai: { mimeType: 'application/pdf', bytes },
    pageTexts: await textLayer(bytes),
  });
}

/** Text per page, or null when the PDF is a scan (no page carries real text). */
async function textLayer(bytes: Uint8Array): Promise<string[] | null> {
  try {
    // pdfjs takes ownership of the buffer it reads, so it gets a copy.
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(doc, { mergePages: false });
    const pages = Array.isArray(text) ? text : [text];
    return pages.some((p) => p.replace(/\s/g, '').length >= MIN_TEXT_CHARS) ? pages : null;
  } catch {
    // The page count succeeded, so the model can still read it; only the quote check is skipped.
    return null;
  }
}

/** Every visible sheet as a pipe table, so the model reads rows and columns as they are. */
async function prepareSpreadsheet(bytes: Uint8Array): Promise<Result<PreparedFile, PreprocessFailure>> {
  const guard = checkOfficeZip(bytes);
  if (!guard.ok)
    return fail(
      guard.error.reason,
      guard.error.reason === 'too_large'
        ? guard.error.message
        : 'The spreadsheet is damaged and cannot be opened',
    );
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as unknown as ArrayBuffer);
  } catch {
    return fail('corrupt', 'The spreadsheet is damaged and cannot be opened');
  }
  const sheets: string[] = [];
  book.eachSheet((sheet) => {
    if (sheet.state !== 'visible') return;
    const rows: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= MAX_TABLE_ROWS) return;
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      const cells = values.map((v) => cellText(v as ExcelJS.CellValue));
      if (cells.some((c) => c !== '')) rows.push(`| ${cells.join(' | ')} |`);
    });
    if (rows.length) sheets.push(`## Sheet: ${sheet.name}\n${rows.join('\n')}`);
  });
  if (sheets.length === 0) return fail('empty', 'The spreadsheet has no data');
  const text = sheets.join('\n\n');
  return ok({
    kind: 'spreadsheet',
    mimeType: XLSX,
    pageCount: 1,
    ai: { mimeType: 'text/plain', bytes: new TextEncoder().encode(text) },
    pageTexts: [text],
  });
}

async function prepareWord(bytes: Uint8Array): Promise<Result<PreparedFile, PreprocessFailure>> {
  const guard = checkOfficeZip(bytes);
  if (!guard.ok)
    return fail(
      guard.error.reason,
      guard.error.reason === 'too_large'
        ? guard.error.message
        : 'The Word file is damaged and cannot be opened',
    );
  let text: string;
  try {
    text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value.trim();
  } catch {
    return fail('corrupt', 'The Word file is damaged and cannot be opened');
  }
  if (!text) return fail('empty', 'The Word file has no text');
  return ok({
    kind: 'word',
    mimeType: DOCX,
    pageCount: 1,
    ai: { mimeType: 'text/plain', bytes: new TextEncoder().encode(text) },
    pageTexts: [text],
  });
}
