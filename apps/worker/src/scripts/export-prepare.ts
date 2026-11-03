import {
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  closeSync,
} from 'node:fs';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { MAX_ARCHIVE_BYTES } from '@marsa/integrations';
import { Zip, ZipDeflate } from 'fflate';
import { headerDate, planExport, type ExportFile } from '../export-prepare';
import { arg } from './shadow-common';

// `pnpm export:prepare --input <readpst folder> [--days 90] [--until YYYY-MM-DD] [--include "Quotes,…"]
//                      [--out <folder>] [--part-mb 95]` (B230): after `readpst -e -o <folder> export.pst`,
// keeps the mail of Inbox and Sent Items of the last N days and writes zips under the upload limit, each
// ready for /ops › the company › Import past emails. Reads and writes local files only.

const input = arg('input');
if (!input) {
  process.stderr.write(
    'Usage: pnpm export:prepare --input <readpst -e folder> [--days 90] [--until YYYY-MM-DD]\n' +
      '                           [--include "Folder,Other folder"] [--out <folder>] [--part-mb 95]\n',
  );
  process.exit(2);
}
const root = resolve(process.env.INIT_CWD ?? process.cwd());
const from = resolve(root, input);
if (!existsSync(from) || !statSync(from).isDirectory()) {
  process.stderr.write(`Not a folder: ${from}\n`);
  process.exit(2);
}
const out = resolve(root, arg('out') ?? `${from.replace(/[\\/]+$/, '')}-prepared`);
if (out === from || out.startsWith(`${from}${sep}`)) {
  process.stderr.write('Write the parts outside the export folder (--out).\n');
  process.exit(2);
}
const days = Number(arg('days') ?? 90);
const untilText = arg('until');
const until = untilText ? new Date(`${untilText}T23:59:59Z`) : null;
const partMb = Number(arg('part-mb') ?? 95);
if (!Number.isInteger(days) || days < 1 || days > 365 || (until && Number.isNaN(until.getTime()))) {
  process.stderr.write('--days is 1 to 365 and --until a date like 2026-10-31.\n');
  process.exit(2);
}
if (!(partMb > 0 && partMb * 1024 * 1024 < MAX_ARCHIVE_BYTES)) {
  process.stderr.write(
    `--part-mb must stay under the ${MAX_ARCHIVE_BYTES / (1024 * 1024)} MB upload limit.\n`,
  );
  process.exit(2);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.')) return [];
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.isFile() ? [p] : [];
  });
}

/** The first 64 KB: Microsoft 365's transport headers (ARC, anti-spam) can run past 16 KB. */
function head(path: string): string {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).toString('latin1');
  } finally {
    closeSync(fd);
  }
}

const files: ExportFile[] = walk(from).map((p) => {
  const path = relative(from, p).split(sep).join('/');
  return {
    path,
    size: statSync(p).size,
    date: /\.eml$/i.test(p) ? headerDate(head(p)) : null,
  };
});
const plan = planExport(files, {
  days,
  until,
  include: (arg('include') ?? '').split(','),
  maxMessageBytes: 30 * 1024 * 1024,
  partBytes: partMb * 1024 * 1024,
});

async function writeZip(target: string, part: ExportFile[]): Promise<number> {
  const stream = createWriteStream(target);
  let written = 0;
  const done = new Promise<void>((ok, fail) => {
    stream.on('finish', ok);
    stream.on('error', fail);
  });
  const zip = new Zip((error, chunk, final) => {
    if (error) throw error;
    written += chunk.length;
    stream.write(chunk);
    if (final) stream.end();
  });
  for (const f of part) {
    const entry = new ZipDeflate(f.path, { level: 6 });
    zip.add(entry);
    entry.push(readFileSync(join(from, ...f.path.split('/'))), true);
  }
  zip.end();
  await done;
  return written;
}

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
const lines = [
  `Export: ${from}`,
  `Files: ${files.length}, emails kept: ${plan.kept.length}`,
  plan.window
    ? `Window: ${plan.window.from} to ${plan.window.to} (${days} days)`
    : 'Window: none, no email kept',
  `Inbox ${plan.byFolder.inbox} · Sent Items ${plan.byFolder.sent} · other folders ${plan.byFolder.other}`,
  `By month: ${
    Object.entries(plan.byMonth)
      .map(([m, n]) => `${m} ${n}`)
      .join(' · ') || '-'
  }`,
  'Left out:',
  ...(plan.skipped.length ? plan.skipped.map((s) => `  ${s.count} × ${s.reason}`) : ['  nothing']),
];
process.stdout.write(`${lines.join('\n')}\n`);
if (plan.byFolder.sent === 0 && plan.kept.length > 0)
  process.stdout.write(
    'Warning: no Sent Items mail. Set the company email domains on /ops before importing, or the shadow run has nothing to compare.\n',
  );
if (plan.parts.length === 0) process.exit(1);

mkdirSync(out, { recursive: true });
const name = basename(from).replace(/[^A-Za-z0-9._-]+/g, '-') || 'export';
// Parts of an earlier run would otherwise sit beside these and be uploaded twice.
for (const old of readdirSync(out))
  if (old.startsWith(`${name}-part`) && old.endsWith('.zip')) rmSync(join(out, old));
for (const [i, part] of plan.parts.entries()) {
  const target = join(out, `${name}-part${i + 1}-of-${plan.parts.length}.zip`);
  const bytes = await writeZip(target, part);
  if (bytes >= MAX_ARCHIVE_BYTES) {
    process.stderr.write(
      `${target} is ${mb(bytes)}: over the upload limit. Run again with a smaller --part-mb.\n`,
    );
    process.exit(1);
  }
  process.stdout.write(`Wrote ${target}: ${part.length} emails, ${mb(bytes)}\n`);
}
process.stdout.write(
  'Upload the parts one by one on /ops › the company › Import past emails, oldest first.\n',
);
