import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { chromium } from 'playwright';
import { KCS_10336_SCENARIO } from '../src/documents/data';
import { renderInvoiceHtml, SCENARIO_INVOICES } from '../src/documents/invoices';
import { renderHtml } from '../src/documents/templates';
import { renderPartnerRateHtml } from '../src/demo/scenarios/partner-rate';

// `pnpm --filter @marsa/fixtures scenarios`: the attachments the demo scenarios inject (09 §3.3) into
// committed/scenarios/. Existing files are kept, because offline recordings are keyed by their hashes:
// pass --force to re-render (and record the scenarios again).

const force = process.argv.includes('--force');
const OUT = join(new URL('../', import.meta.url).pathname, 'committed', 'scenarios');

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const pdfOf = async (html: string): Promise<Uint8Array> => {
    await page.setContent(html, { waitUntil: 'load' });
    return page.pdf({ format: 'A4', printBackground: true, margin: { top: '0', bottom: '0' } });
  };
  const files: Array<[string, () => Promise<Uint8Array>]> = [
    ['inv-20977.pdf', () => pdfOf(renderInvoiceHtml(SCENARIO_INVOICES.inv20977))],
    [
      'kcs-10336-documents.pdf',
      async () => {
        // One file with the three documents, as a shipper sends them.
        const out = await PDFDocument.create();
        for (const d of [KCS_10336_SCENARIO.bl, KCS_10336_SCENARIO.packingList, KCS_10336_SCENARIO.invoice]) {
          const src = await PDFDocument.load(await pdfOf(renderHtml(d)));
          for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
        }
        return out.save({ useObjectStreams: false });
      },
    ],
    ['rift-valley-rate.pdf', () => pdfOf(renderPartnerRateHtml())],
  ];
  let written = 0;
  for (const [name, make] of files) {
    const path = join(OUT, name);
    if (existsSync(path) && !force) continue;
    writeFileSync(path, await make());
    written++;
  }
  await browser.close();
  const kept = files.length - written;
  process.stdout.write(`scenario attachments: ${written} written, ${kept} kept\n`);
}

await main();
