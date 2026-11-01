import { err, ok, type Result } from '@marsa/core/result';
import { Inflate } from 'fflate';

// Past emails handed over as files (M14 "Import past emails"): a .zip of .eml files, with subfolders the
// way Outlook saves a dragged folder ("Inbox/…", "Sent Items/…"), or an .mbox (Gmail Takeout, Thunderbird,
// `readpst` from a .pst). The archive is read one page of messages at a time, so a 90-day export never
// sits unpacked in memory, and every entry is inflated in small slices with its output counted, because
// a zip's declared sizes can lie (B122). Outlook .msg files are not read: no maintained MIT/BSD parser
// exists (B203); they are reported per file.

/** One email at most, as for a forwarded message (B102). */
export const MAX_MESSAGE_BYTES = 30 * 1024 * 1024;
/**
 * The archive as uploaded: 100 MB while the upload is held in memory (about three times) in a 1 GiB web
 * container and each page reads the whole archive again (B222). Streaming both is the fix that raises it.
 */
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
/** Emails in one archive. */
export const MAX_ARCHIVE_MESSAGES = 20_000;
/** Unpacked bytes one page may produce before it stops early (the rest waits for the next page). */
const PAGE_BYTES = 100 * 1024 * 1024;
const SLICE = 4 * 1024;

export type ArchiveKind = 'zip' | 'mbox';
export type ArchiveFolder = 'inbox' | 'sent' | null;

export interface ArchiveEntry {
  /** The position in the archive: the page cursor. */
  index: number;
  path: string;
  folder: ArchiveFolder;
  bytes: Uint8Array;
}

export interface ArchiveIssue {
  path: string;
  message: string;
}

export interface ArchivePage {
  entries: ArchiveEntry[];
  issues: ArchiveIssue[];
  /** The index to continue from, or null when the archive is read to its end. */
  next: number | null;
  total: number;
}

export type ArchiveError = { reason: 'unsupported' | 'corrupt' | 'too_large'; message: string };

const MSG_NOTE =
  'Outlook .msg files cannot be read. Save the folder as .eml files (Outlook on the web, or Outlook for Mac) or export it as .mbox';

/** What a file is, by its first bytes and then its name. */
export function archiveKind(filename: string, bytes: Uint8Array): ArchiveKind | null {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)
    return 'zip';
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 5));
  if (head === 'From ' || /\.mbox$/i.test(filename)) return 'mbox';
  return null;
}

const SENT =
  /^(sent|sent items|sent mail|sent messages|sent email|outbox|المرسلة|العناصر المرسلة|البريد المرسل)$/i;
const INBOX = /^(inbox|البريد الوارد|الوارد)$/i;

/** "Kanzara/Sent Items/RE quote.eml" → sent; the innermost folder that names one wins. */
export function folderOf(path: string): ArchiveFolder {
  const parts = path.split(/[\\/]/).slice(0, -1).reverse();
  for (const p of parts) {
    const name = p.trim();
    if (SENT.test(name)) return 'sent';
    if (INBOX.test(name)) return 'inbox';
  }
  return null;
}

/** Reads one page: `limit` emails from `from` (the index of the next entry). */
export function readArchivePage(
  bytes: Uint8Array,
  kind: ArchiveKind,
  page: { from: number; limit: number },
): Result<ArchivePage, ArchiveError> {
  if (bytes.length > MAX_ARCHIVE_BYTES)
    return err({
      reason: 'too_large',
      message: 'The file is over 100 MB. Split the export into smaller files',
    });
  return kind === 'zip' ? zipPage(bytes, page) : mboxPage(bytes, page);
}

// ---------- .zip of .eml ----------

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function zipEntries(b: Uint8Array): ZipEntry[] | ArchiveError {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { reason: 'corrupt', message: 'The zip file is damaged and cannot be opened' };
  const count = u16(b, eocd + 10);
  const cdOffset = u32(b, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff)
    return { reason: 'too_large', message: 'The zip file is too large. Split the export into smaller files' };
  const out: ZipEntry[] = [];
  const utf8 = new TextDecoder('utf-8');
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50)
      return { reason: 'corrupt', message: 'The zip file is damaged and cannot be opened' };
    const nameLength = u16(b, p + 28);
    const compressedSize = u32(b, p + 20);
    const localOffset = u32(b, p + 42);
    if (compressedSize === 0xffffffff || localOffset === 0xffffffff)
      return {
        reason: 'too_large',
        message: 'The zip file is too large. Split the export into smaller files',
      };
    out.push({
      name: utf8.decode(b.subarray(p + 46, p + 46 + nameLength)),
      method: u16(b, p + 10),
      compressedSize,
      localOffset,
    });
    p += 46 + nameLength + u16(b, p + 30) + u16(b, p + 32);
  }
  return out;
}

/** An entry's bytes, inflated in slices; null past `budget` bytes or when it cannot be read. */
function inflateEntry(b: Uint8Array, e: ZipEntry, budget: number): Uint8Array | 'too_large' | null {
  const at = e.localOffset;
  if (at + 30 > b.length || u32(b, at) !== 0x04034b50) return null;
  const start = at + 30 + u16(b, at + 26) + u16(b, at + 28);
  const data = b.subarray(start, Math.min(b.length, start + e.compressedSize));
  if (e.method === 0) return data.length > budget ? 'too_large' : data.slice();
  if (e.method !== 8) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflate = new Inflate((chunk) => {
    total += chunk.length;
    if (total <= budget) chunks.push(chunk);
  });
  try {
    for (let i = 0; i < data.length && total <= budget; i += SLICE) {
      const end = Math.min(i + SLICE, data.length);
      inflate.push(data.subarray(i, end), end === data.length);
    }
  } catch {
    return null;
  }
  if (total > budget) return 'too_large';
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

const isNoise = (name: string) =>
  name.endsWith('/') ||
  name.startsWith('__MACOSX/') ||
  /(^|\/)\.[^/]*$/.test(name) ||
  /(^|\/)Thumbs\.db$/i.test(name);

function zipPage(b: Uint8Array, page: { from: number; limit: number }): Result<ArchivePage, ArchiveError> {
  const listed = zipEntries(b);
  if (!Array.isArray(listed)) return err(listed);
  // Every file but folders and system litter, in the archive's order: .msg and others are reported once.
  const files = listed.filter((e) => !isNoise(e.name));
  if (files.length > MAX_ARCHIVE_MESSAGES)
    return err({
      reason: 'too_large',
      message: `The file holds over ${MAX_ARCHIVE_MESSAGES} emails. Split it`,
    });
  const entries: ArchiveEntry[] = [];
  const issues: ArchiveIssue[] = [];
  let used = 0;
  let i = page.from;
  for (; i < files.length && entries.length + issues.length < page.limit && used < PAGE_BYTES; i++) {
    const e = files[i]!;
    if (/\.msg$/i.test(e.name)) {
      issues.push({ path: e.name, message: MSG_NOTE });
      continue;
    }
    if (!/\.eml$/i.test(e.name)) {
      issues.push({ path: e.name, message: 'Not an email (.eml): skipped' });
      continue;
    }
    const bytes = inflateEntry(b, e, MAX_MESSAGE_BYTES);
    if (bytes === 'too_large') {
      issues.push({ path: e.name, message: 'The email is over 30 MB: skipped' });
      continue;
    }
    if (!bytes) {
      issues.push({ path: e.name, message: 'The email is damaged and cannot be read' });
      continue;
    }
    used += bytes.length;
    entries.push({ index: i, path: e.name, folder: folderOf(e.name), bytes });
  }
  return ok({ entries, issues, next: i < files.length ? i : null, total: files.length });
}

// ---------- .mbox ----------

/**
 * Byte offsets of each message's separator line: "From <sender> <asctime date>" at the start of the file
 * or of a line. The date is required, so an unescaped body line that starts with "From " is not a split.
 */
function mboxStarts(b: Uint8Array): number[] {
  const starts: number[] = [];
  const latin = new TextDecoder('latin1');
  const SEPARATOR = /^From \S+ +.*\d{1,2}:\d{2}(:\d{2})?.*\d{4}/;
  const isFrom = (at: number) => {
    if (!(
      b[at] === 0x46 &&
      b[at + 1] === 0x72 &&
      b[at + 2] === 0x6f &&
      b[at + 3] === 0x6d &&
      b[at + 4] === 0x20
    ))
      return false;
    let end = b.indexOf(0x0a, at);
    if (end < 0) end = b.length;
    return SEPARATOR.test(latin.decode(b.subarray(at, Math.min(end, at + 300))));
  };
  if (isFrom(0)) starts.push(0);
  for (let i = 0; i < b.length - 5; i++) if (b[i] === 0x0a && isFrom(i + 1)) starts.push(i + 1);
  return starts;
}

/** One message out of an mbox: the separator line dropped, ">From " un-escaped (mboxrd and mboxo). */
function mboxMessage(raw: Uint8Array): Uint8Array {
  // Bytes, not text: an 8-bit body must come out exactly as it went in.
  const body = raw.subarray(raw.indexOf(0x0a) + 1);
  const out = new Uint8Array(body.length);
  let o = 0;
  let lineStart = true;
  for (let i = 0; i < body.length; i++) {
    if (lineStart && body[i] === 0x3e) {
      let j = i;
      while (body[j] === 0x3e) j++;
      const from =
        body[j] === 0x46 &&
        body[j + 1] === 0x72 &&
        body[j + 2] === 0x6f &&
        body[j + 3] === 0x6d &&
        body[j + 4] === 0x20;
      if (from) i++; // drop one ">" of ">From " / ">>From "
    }
    out[o++] = body[i]!;
    lineStart = body[i] === 0x0a;
  }
  return out.subarray(0, o);
}

/** Gmail Takeout marks sent mail with an X-Gmail-Labels header. */
function mboxFolder(message: Uint8Array): ArchiveFolder {
  const head = new TextDecoder('latin1').decode(message.subarray(0, Math.min(message.length, 16_384)));
  const end = head.search(/\r?\n\r?\n/);
  const headers = end >= 0 ? head.slice(0, end) : head;
  const labels = /^X-Gmail-Labels:\s*(.*(?:\r?\n[ \t].*)*)/im.exec(headers)?.[1] ?? '';
  if (/(^|,)\s*Sent\s*(,|$)/i.test(labels)) return 'sent';
  if (/(^|,)\s*Inbox\s*(,|$)/i.test(labels)) return 'inbox';
  const folder = /^X-Folder:\s*(.+)$/im.exec(headers)?.[1]?.trim();
  return folder ? folderOf(`${folder}/x`) : null;
}

function mboxPage(b: Uint8Array, page: { from: number; limit: number }): Result<ArchivePage, ArchiveError> {
  const starts = mboxStarts(b);
  if (starts.length === 0) return err({ reason: 'unsupported', message: 'The file is not an .mbox mailbox' });
  if (starts.length > MAX_ARCHIVE_MESSAGES)
    return err({
      reason: 'too_large',
      message: `The file holds over ${MAX_ARCHIVE_MESSAGES} emails. Split it`,
    });
  const entries: ArchiveEntry[] = [];
  const issues: ArchiveIssue[] = [];
  let used = 0;
  let i = page.from;
  for (; i < starts.length && entries.length + issues.length < page.limit && used < PAGE_BYTES; i++) {
    const raw = b.subarray(starts[i]!, starts[i + 1] ?? b.length);
    const path = `message ${i + 1}`;
    if (raw.length > MAX_MESSAGE_BYTES) {
      issues.push({ path, message: 'The email is over 30 MB: skipped' });
      continue;
    }
    const bytes = mboxMessage(raw);
    used += bytes.length;
    entries.push({ index: i, path, folder: mboxFolder(bytes), bytes });
  }
  return ok({ entries, issues, next: i < starts.length ? i : null, total: starts.length });
}

/**
 * The addresses that sent the archive's Sent folder (at most `limit`): the forwarder's own people. A shadow
 * run happens before the client has users or a mailbox in Marsa, so their own addresses come from here;
 * without them a colleague's forward in the Inbox is filed under the colleague, not the customer.
 */
export function archiveSentSenders(bytes: Uint8Array, kind: ArchiveKind, limit = 50): Set<string> {
  const found = new Set<string>();
  let from = 0;
  for (let pages = 0; pages < 200 && found.size < limit; pages++) {
    const page = readArchivePage(bytes, kind, { from, limit: 200 });
    if (!page.ok) break;
    for (const e of page.value.entries) {
      if (e.folder !== 'sent') continue;
      const head =
        new TextDecoder('latin1').decode(e.bytes.subarray(0, 16 * 1024)).split(/\r?\n\r?\n/)[0] ?? '';
      const line = /^from:[ \t]*(.*(?:\r?\n[ \t].*)*)/im.exec(head)?.[1] ?? '';
      const address = (
        /<([^<>\s]+@[^<>\s]+)>/.exec(line)?.[1] ?? /([^\s<>"]+@[^\s<>"]+)/.exec(line)?.[1]
      )?.toLowerCase();
      if (address) found.add(address);
      if (found.size >= limit) break;
    }
    if (page.value.next === null) break;
    from = page.value.next;
  }
  return found;
}
