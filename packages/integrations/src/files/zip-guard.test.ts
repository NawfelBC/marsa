import ExcelJS from 'exceljs';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { preprocessFile } from './preprocess';
import { readTables } from './table';
import { readTenderWorkbook } from './tender-workbook';
import { checkOfficeZip, MAX_UNZIPPED_BYTES, TOO_LARGE_UNZIPPED } from './zip-guard';

// Zip bombs dressed as Office files (B122): built by streaming zeros through the compressor, so the test
// itself never holds the unpacked size in memory. Building one (260 MB through the compressor) takes
// seconds on a CI runner, so each is built once, before the tests, at level 1 (zeros pack as tightly as at
// level 9): the tests' own time limit then measures the guard, not the setup. The guard itself inflates up
// to 200 MB per call (it counts, it doesn't trust the header), so the tests that call it on a bomb get 30 s.

const MB = 1024 * 1024;
const built = new Map<string, Uint8Array>();

/** A zip whose first part is named like an Excel sheet and unpacks to `unpackedMb` of zeros. */
function bomb(unpackedMb: number, name = 'xl/worksheets/sheet1.xml'): Uint8Array {
  const key = `${unpackedMb}:${name}`;
  const cached = built.get(key);
  if (cached) return cached;
  const out: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    out.push(chunk);
  });
  const part = new ZipDeflate(name, { level: 1 });
  zip.add(part);
  const zeros = new Uint8Array(MB);
  for (let i = 0; i < unpackedMb; i++) part.push(zeros, i === unpackedMb - 1);
  zip.end();
  const all = new Uint8Array(out.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of out) {
    all.set(c, at);
    at += c.length;
  }
  built.set(key, all);
  return all;
}

async function realXlsx(): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Packing list');
  sheet.addRow(['Carton', 'Gross kg']);
  for (let i = 1; i <= 200; i++) sheet.addRow([`CTN-${i}`, 12.5]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe('checkOfficeZip (B122)', () => {
  beforeAll(() => {
    bomb(260);
    bomb(260, 'word/document.xml');
    bomb(20);
    bomb(2);
  }, 120_000);

  it('a real spreadsheet passes, with its unpacked size counted', async () => {
    const r = checkOfficeZip(await realXlsx());
    expect(r.ok && r.value.unzippedBytes).toBeGreaterThan(1000);
  });

  it('a part that unpacks past 200 MB is refused without unpacking it all', () => {
    const b = bomb(260);
    expect(b.length).toBeLessThan(MB);
    expect(checkOfficeZip(b)).toEqual({
      ok: false,
      error: { reason: 'too_large', message: TOO_LARGE_UNZIPPED },
    });
    expect(MAX_UNZIPPED_BYTES).toBe(200 * MB);
  }, 30_000);

  it('a small file that unpacks over 100 times its size past 10 MB is refused', () => {
    expect(checkOfficeZip(bomb(20)).ok).toBe(false);
    // Small and very compressible is normal (empty sheets, styles): accepted.
    expect(checkOfficeZip(bomb(2)).ok).toBe(true);
  });

  it('stored parts count at their size; a damaged zip is corrupt', () => {
    const out: Uint8Array[] = [];
    const zip = new Zip((_e, c) => out.push(c));
    const part = new ZipPassThrough('word/document.xml');
    zip.add(part);
    part.push(new TextEncoder().encode('<w:document/>'), true);
    zip.end();
    const bytes = new Uint8Array(Buffer.concat(out));
    expect(checkOfficeZip(bytes)).toEqual({ ok: true, value: { unzippedBytes: 13 } });
    expect(checkOfficeZip(bytes.subarray(0, 40)).ok).toBe(false);
    expect(checkOfficeZip(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toMatchObject({
      ok: false,
      error: { reason: 'corrupt' },
    });
  });

  it('every reader refuses a bomb with "a person will look", never a crash', async () => {
    const b = bomb(260);
    expect(await preprocessFile(b)).toEqual({
      ok: false,
      error: { reason: 'too_large', message: TOO_LARGE_UNZIPPED },
    });
    expect(await preprocessFile(bomb(260, 'word/document.xml'))).toMatchObject({
      ok: false,
      error: { reason: 'too_large' },
    });
    expect(await readTables(b, 'rates.xlsx')).toEqual({ ok: false, error: { message: TOO_LARGE_UNZIPPED } });
    expect(await readTenderWorkbook(b, 'tender.xlsx')).toEqual({
      ok: false,
      error: { message: TOO_LARGE_UNZIPPED },
    });
  }, 30_000);
});
