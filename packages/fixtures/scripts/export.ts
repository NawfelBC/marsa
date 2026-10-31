import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { buildKanzaraExport } from '../src/rate-memory/export';
import { buildEml, mboxEntry } from '../src/rate-memory/mime';

// `pnpm fixtures:export` (M14 §6): a 30-day export of the demo company's mailbox, the files a forwarder
// would hand over for a shadow run: a .zip of .eml files in Inbox and Sent Items folders (the way Outlook
// saves a dragged folder), the same emails as an .mbox, and the answer key. Regenerated, never committed.

const OUT = new URL('../../../storage/generated/shadow-export/', import.meta.url).pathname;
const BASE = 'kanzara-cargo-30d';
// Fixed entry times keep the zip's bytes the same run after run.
const MTIME = new Date('2026-10-27T00:00:00Z');

const { entries, key } = await buildKanzaraExport();
mkdirSync(OUT, { recursive: true });
const files: Record<string, [Uint8Array, { mtime: Date }]> = {};
const mbox: string[] = [];
for (const e of entries) {
  const eml = buildEml(e.email);
  files[`Kanzara Cargo/${e.file}`] = [eml, { mtime: MTIME }];
  mbox.push(mboxEntry(e.email, eml, e.folder === 'Sent Items' ? 'Sent' : 'Inbox'));
}
writeFileSync(join(OUT, `${BASE}.zip`), zipSync(files, { level: 6 }));
writeFileSync(join(OUT, `${BASE}.mbox`), mbox.join(''));
writeFileSync(join(OUT, `${BASE}.answer-key.json`), `${JSON.stringify(key, null, 2)}\n`);
const sent = entries.filter((e) => e.folder === 'Sent Items').length;
process.stdout.write(
  `${entries.length} emails (${entries.length - sent} Inbox, ${sent} Sent Items), ${key.requests.length} quote requests, ${key.observations.length} prices in the answer key\n` +
    `Wrote ${join(OUT, `${BASE}.zip`)}, .mbox and .answer-key.json\n`,
);
