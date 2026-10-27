import { err, ok, type Result } from '@marsa/core/result';
import { Inflate } from 'fflate';

// Zip-bomb guard for Office files (B122). exceljs and mammoth unzip every part fully in memory, and the
// only limits upstream are on compressed size (30 MB a message, 25 MB a file), so a 25 MB .xlsx could
// unpack to gigabytes and take the worker down. Before either library sees the file, its central
// directory is read and each part is inflated in small slices with the output counted and thrown away:
// the declared sizes can lie, the inflated byte count cannot. Memory stays a few MB whatever the file.

/** Total bytes the parts of one Office file may unpack to. */
export const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;
/** Unpacked to packed size above which a file that also unpacks to more than RATIO_FLOOR is refused. */
export const MAX_ZIP_RATIO = 100;
/** Small files compress very well (empty sheets, styles): the ratio only counts above this. */
const RATIO_FLOOR = 10 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
/** Compressed bytes inflated per step: deflate expands at most ~1032×, so one step stays under ~4 MB. */
const SLICE = 4 * 1024;

export type ZipGuardFailure =
  | { reason: 'too_large'; message: string }
  | { reason: 'corrupt'; message: string };

export const TOO_LARGE_UNZIPPED =
  'The file is too large to read once unpacked; a person will look at it';

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

interface Entry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

/** The central directory's entries, or null when the zip's structure cannot be read. */
function entriesOf(b: Uint8Array): Entry[] | 'zip64' | null {
  // End of central directory: 22 bytes plus a comment of up to 65,535, at the end of the file.
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = u16(b, eocd + 10);
  const cdOffset = u32(b, eocd + 16);
  // Zip64 is for archives over 4 GB or 65,535 parts: no real Office attachment under 25 MB needs it.
  if (count === 0xffff || cdOffset === 0xffffffff) return 'zip64';
  const out: Entry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) return null;
    const compressedSize = u32(b, p + 20);
    const localOffset = u32(b, p + 42);
    if (compressedSize === 0xffffffff || localOffset === 0xffffffff) return 'zip64';
    out.push({ method: u16(b, p + 10), compressedSize, localOffset });
    p += 46 + u16(b, p + 28) + u16(b, p + 30) + u16(b, p + 32);
  }
  return out;
}

/** Bytes one part unpacks to, counted while inflating; stops as soon as `budget` is passed. */
function inflatedSize(data: Uint8Array, budget: number): number | null {
  let total = 0;
  const inflate = new Inflate((chunk) => {
    total += chunk.length;
  });
  try {
    for (let at = 0; at < data.length && total <= budget; at += SLICE) {
      const end = Math.min(at + SLICE, data.length);
      inflate.push(data.subarray(at, end), end === data.length);
    }
  } catch {
    return null;
  }
  return total;
}

/**
 * Whether an Office zip (.xlsx, .docx) is safe to hand to a library that unpacks it in memory: at most
 * `MAX_UNZIPPED_BYTES` in all, and not more than `MAX_ZIP_RATIO` times its own size once past 10 MB.
 */
export function checkOfficeZip(bytes: Uint8Array): Result<{ unzippedBytes: number }, ZipGuardFailure> {
  const entries = entriesOf(bytes);
  if (entries === 'zip64') return err({ reason: 'too_large', message: TOO_LARGE_UNZIPPED });
  if (!entries) return err({ reason: 'corrupt', message: 'The file is damaged and cannot be opened' });
  if (entries.length > MAX_ENTRIES) return err({ reason: 'too_large', message: TOO_LARGE_UNZIPPED });
  const limit = (total: number) =>
    total > MAX_UNZIPPED_BYTES || (total > RATIO_FLOOR && total > bytes.length * MAX_ZIP_RATIO);
  let total = 0;
  for (const e of entries) {
    const at = e.localOffset;
    if (at + 30 > bytes.length || u32(bytes, at) !== 0x04034b50)
      return err({ reason: 'corrupt', message: 'The file is damaged and cannot be opened' });
    const start = at + 30 + u16(bytes, at + 26) + u16(bytes, at + 28);
    const data = bytes.subarray(start, Math.min(bytes.length, start + e.compressedSize));
    let size: number | null;
    if (e.method === 0) size = data.length;
    else if (e.method === 8) size = inflatedSize(data, MAX_UNZIPPED_BYTES - total);
    // Office writes only stored and deflated parts; anything else the libraries cannot read anyway.
    else size = null;
    if (size === null)
      return err({ reason: 'corrupt', message: 'The file is damaged and cannot be opened' });
    total += size;
    if (limit(total)) return err({ reason: 'too_large', message: TOO_LARGE_UNZIPPED });
  }
  return ok({ unzippedBytes: total });
}
