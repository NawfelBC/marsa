import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, preprocessFile, sniffMime } from './preprocess';

const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const read = (path: string) => new Uint8Array(readFileSync(FIXTURES + path));
const KCS_BL = read('committed/kcs-10342/draft-bill-of-lading.pdf');

async function blankPdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 200]);
  return doc.save({ useObjectStreams: false });
}

describe('sniffMime', () => {
  it.each([
    [[0x25, 0x50, 0x44, 0x46, 0x2d], 'application/pdf'],
    [[0x89, 0x50, 0x4e, 0x47, 0x0d], 'image/png'],
    [[0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'],
    [[0xd0, 0xcf, 0x11, 0xe0, 0xa1], 'application/x-ole-storage'],
    [[0x68, 0x65, 0x6c, 0x6c, 0x6f], null],
  ])('%j → %s', (bytes, mime) => {
    expect(sniffMime(new Uint8Array(bytes))).toBe(mime);
  });

  it('reads HEIC photos and Office zips by content, not by name', () => {
    const heic = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic')]);
    expect(sniffMime(heic)).toBe('image/heic');
    expect(sniffMime(read('committed/files/packing-list.docx'))).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });
});

describe('preprocessFile', () => {
  it('a generated PDF: page count and its text layer for the quote check', async () => {
    const r = await preprocessFile(KCS_BL);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ kind: 'pdf', mimeType: 'application/pdf', pageCount: 1 });
    expect(r.value.ai.bytes).toBe(KCS_BL);
    expect(r.value.pageTexts?.[0]).toContain('MSKU4821930');
    expect(r.value.pageTexts?.[0]).toContain('18,400.000');
  });

  it('a scanned PDF has no text layer, so the quote check is skipped', async () => {
    const r = await preprocessFile(
      read('golden/document.extract.bill_of_lading/005-bl-105/files/document.pdf'),
    );
    expect(r.ok && r.value.pageTexts).toBeNull();
  });

  it('a multi-document PDF keeps one text per page', async () => {
    const r = await preprocessFile(read('golden/document.identify_type/022-multi-1/files/document.pdf'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.pageCount).toBeGreaterThanOrEqual(4);
    expect(r.value.pageTexts).toHaveLength(r.value.pageCount);
  });

  it('a password-protected PDF fails as encrypted (edge case 10)', async () => {
    const plain = new TextDecoder('latin1').decode(await blankPdf(1));
    const locked = plain.replace('trailer\n<<', 'trailer\n<<\n/Encrypt << /Filter /Standard /V 1 /R 2 >>');
    expect(locked).not.toBe(plain);
    const r = await preprocessFile(Uint8Array.from(locked, (c) => c.charCodeAt(0)));
    expect(r).toMatchObject({ ok: false, error: { reason: 'encrypted' } });
  });

  it('a PDF that only restricts printing or copying is read; one that needs a password is refused', async () => {
    const restricted = await preprocessFile(read('committed/files/restricted.pdf'));
    expect(restricted).toMatchObject({ ok: true, value: { kind: 'pdf', pageCount: 1 } });
    expect(await preprocessFile(read('committed/files/password.pdf'))).toMatchObject({
      ok: false,
      error: { reason: 'encrypted' },
    });
  });

  it('a damaged PDF fails as corrupt', async () => {
    const r = await preprocessFile(new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog'));
    expect(r).toMatchObject({ ok: false, error: { reason: 'corrupt' } });
  });

  it('limits: more than 60 pages, more than 25 MB, empty', async () => {
    expect(await preprocessFile(await blankPdf(61))).toMatchObject({
      ok: false,
      error: { reason: 'too_many_pages' },
    });
    expect((await preprocessFile(await blankPdf(60))).ok).toBe(true);
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(new TextEncoder().encode('%PDF-1.7'));
    expect(await preprocessFile(big)).toMatchObject({ ok: false, error: { reason: 'too_large' } });
    expect(await preprocessFile(new Uint8Array())).toMatchObject({ ok: false, error: { reason: 'empty' } });
  });

  it('images go to the model as images', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect(await preprocessFile(png)).toMatchObject({
      ok: true,
      value: { kind: 'image', mimeType: 'image/png', pageCount: 1, pageTexts: null },
    });
  });

  it('a TIFF scan goes to the model as a PNG; a multi-page fax as a PDF of its pages (02 §3.2 step 1)', async () => {
    const page = (background: string) =>
      sharp({ create: { width: 40, height: 30, channels: 3, background } })
        .png()
        .toBuffer();
    const single = new Uint8Array(
      await sharp(await page('#fff'))
        .tiff()
        .toBuffer(),
    );
    const one = await preprocessFile(single);
    expect(one).toMatchObject({
      ok: true,
      value: { kind: 'image', mimeType: 'image/tiff', pageCount: 1, ai: { mimeType: 'image/png' } },
    });
    if (one.ok) expect(sniffMime(one.value.ai.bytes)).toBe('image/png');

    const fax = await sharp([await page('#fff'), await page('#000'), await page('#888')], {
      join: { animated: true },
    })
      .tiff()
      .toBuffer();
    const three = await preprocessFile(new Uint8Array(fax));
    expect(three).toMatchObject({
      ok: true,
      value: { kind: 'pdf', mimeType: 'image/tiff', pageCount: 3, ai: { mimeType: 'application/pdf' } },
    });
    if (three.ok) expect((await PDFDocument.load(three.value.ai.bytes)).getPageCount()).toBe(3);
  });

  it('a damaged TIFF fails as corrupt', async () => {
    const broken = new Uint8Array([0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4, 5, 6]);
    expect(await preprocessFile(broken)).toMatchObject({ ok: false, error: { reason: 'corrupt' } });
  });

  it('an Excel packing list becomes a table in text (edge case 15); hidden sheets are left out', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Packing list');
    sheet.addRow(['Marks', 'Packages', 'Net kg', 'Gross kg']);
    sheet.addRow(['GSW/MUN/01-42', '42 bundles', 17_860, 18_040]);
    sheet.addRow([]);
    sheet.addRow(['Total', { formula: 'B2', result: 42 }, null, new Date('2026-10-24T00:00:00Z')]);
    book.addWorksheet('Rates', { state: 'hidden' }).addRow(['secret', 1]);
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    const r = await preprocessFile(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const text = new TextDecoder().decode(r.value.ai.bytes);
    expect(r.value.ai.mimeType).toBe('text/plain');
    expect(text).toBe(
      [
        '## Sheet: Packing list',
        '| Marks | Packages | Net kg | Gross kg |',
        '| GSW/MUN/01-42 | 42 bundles | 17860 | 18040 |',
        '| Total | 42 |  | 2026-10-24 |',
      ].join('\n'),
    );
    expect(r.value.pageTexts).toEqual([text]);
  });

  it('a Word file becomes plain text', async () => {
    const r = await preprocessFile(read('committed/files/packing-list.docx'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.kind).toBe('word');
    expect(new TextDecoder().decode(r.value.ai.bytes)).toContain('GROSS WEIGHT: 18,040 KGS');
  });

  it('old Office formats and unknown files are refused with a reason', async () => {
    expect(await preprocessFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]))).toMatchObject({
      ok: false,
      error: { reason: 'unsupported' },
    });
    expect(await preprocessFile(new TextEncoder().encode('hello world'))).toMatchObject({
      ok: false,
      error: { reason: 'unsupported' },
    });
  });
});
