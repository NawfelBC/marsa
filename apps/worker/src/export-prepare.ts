import { addDays } from '@marsa/core/time';
import { folderOf } from '@marsa/integrations';

// B230: what of a readpst `-e` folder goes into "Import past emails". A .pst holds every folder and every
// year, and the upload has no date filter and a 100 MB limit (B222): this keeps the mail of Inbox and Sent
// Items (or folders the operator names) of the last N days, leaves out what the import would refuse or
// misread (a draft never sent would count as a sent price), and splits the rest into parts under the
// limit. Oldest first, so each part holds a run of weeks with both folders: the import reads the Sent
// Items senders of each part as the company's own people.

export interface ExportFile {
  /** Relative to the export folder, "/" separated. */
  path: string;
  size: number;
  /** The Date header, null when there is none. */
  date: Date | null;
}

export interface PrepareOptions {
  days: number;
  /** The window's last day; null: the newest email kept. */
  until: Date | null;
  /** Other folder names to keep (any level), compared without case. */
  include: string[];
  maxMessageBytes: number;
  partBytes: number;
}

export interface ExportPlan {
  /** YYYY-MM-DD, inclusive; null when no email is left. */
  window: { from: string; to: string } | null;
  kept: ExportFile[];
  skipped: Array<{ reason: string; count: number }>;
  byFolder: { inbox: number; sent: number; other: number };
  byMonth: Record<string, number>;
  parts: ExportFile[][];
}

/** A zip entry's own bytes besides the data: headers twice and the name twice. */
const ENTRY_OVERHEAD = 128;

const KIND_OF_EXTENSION: Record<string, string> = {
  ics: 'A calendar item (.ics)',
  vcf: 'A contact (.vcf)',
  msg: 'An Outlook .msg file (export as .pst and use readpst -e)',
};

/** The Date header of an email's first bytes; null when missing or unreadable. */
export function headerDate(head: string): Date | null {
  const end = head.search(/\r?\n\r?\n/);
  const headers = (end >= 0 ? head.slice(0, end) : head).replace(/\r?\n[ \t]+/g, ' ');
  const raw = /^Date:[ \t]*(.+)$/im.exec(headers)?.[1];
  if (!raw) return null;
  const value = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time);
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Folders of mail never sent: read by sender, a draft quote would count as a sold price. */
const NEVER_SENT = /^(drafts|outbox|المسودات|علبة الصادر)$/i;

export function planExport(files: ExportFile[], options: PrepareOptions): ExportPlan {
  const include = options.include.map((f) => f.trim().toLowerCase()).filter(Boolean);
  const reasons = new Map<string, number>();
  const skip = (reason: string) => reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  const mail: Array<ExportFile & { folder: 'inbox' | 'sent' | 'other'; date: Date }> = [];
  for (const f of files) {
    const ext = /\.([^./]+)$/.exec(f.path)?.[1]?.toLowerCase() ?? '';
    if (ext !== 'eml') {
      skip(KIND_OF_EXTENSION[ext] ?? `Not an email (${ext ? `.${ext}` : 'no extension'})`);
      continue;
    }
    const dirs = f.path.split('/').slice(0, -1);
    const unsent = dirs.find((d) => NEVER_SENT.test(d.trim()));
    if (unsent) {
      skip(`Folder "${unsent}" (never sent)`);
      continue;
    }
    const named = folderOf(f.path);
    const folder = named ?? (dirs.some((d) => include.includes(d.toLowerCase())) ? 'other' : null);
    if (!folder) {
      skip(`Folder "${dirs.at(-1) ?? '(top)'}" (not Inbox or Sent Items)`);
      continue;
    }
    if (f.size > options.maxMessageBytes) {
      skip(`Over ${Math.round(options.maxMessageBytes / (1024 * 1024))} MB`);
      continue;
    }
    if (!f.date) {
      skip('No Date header');
      continue;
    }
    mail.push({ ...f, folder, date: f.date });
  }
  const newest = mail.reduce<Date | null>((n, f) => (n === null || f.date > n ? f.date : n), null);
  const end = options.until ?? newest;
  // N days, both ends counted.
  const window = end ? { from: addDays(day(end), -(options.days - 1)), to: day(end) } : null;
  const kept = window
    ? mail
        .filter((f) => {
          const d = day(f.date);
          if (d < window.from) skip(`Older than ${window.from}`);
          else if (d > window.to) skip(`Newer than ${window.to}`);
          else return true;
          return false;
        })
        .sort((a, b) => a.date.getTime() - b.date.getTime() || a.path.localeCompare(b.path))
    : [];
  const byFolder = { inbox: 0, sent: 0, other: 0 };
  const byMonth: Record<string, number> = {};
  for (const f of kept) {
    byFolder[f.folder] += 1;
    const month = day(f.date).slice(0, 7);
    byMonth[month] = (byMonth[month] ?? 0) + 1;
  }
  const parts: ExportFile[][] = [];
  let current: ExportFile[] = [];
  let bytes = 0;
  for (const f of kept) {
    const cost = f.size + ENTRY_OVERHEAD + 2 * Buffer.byteLength(f.path);
    if (current.length > 0 && bytes + cost >= options.partBytes) {
      parts.push(current);
      current = [];
      bytes = 0;
    }
    current.push({ path: f.path, size: f.size, date: f.date });
    bytes += cost;
  }
  if (current.length > 0) parts.push(current);
  return {
    window: kept.length > 0 ? window : null,
    kept: kept.map(({ path, size, date }) => ({ path, size, date })),
    skipped: [...reasons]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    byFolder,
    byMonth,
    parts,
  };
}
