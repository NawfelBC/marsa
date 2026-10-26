import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { chromium } from 'playwright';
import { format, resolveConfig } from 'prettier';
import sharp from 'sharp';
import {
  airWaybill,
  arabicCertificate,
  arabicInvoice,
  arrivalNotice,
  billOfLading,
  certificateOfOrigin,
  commercialInvoice,
  deliveryOrder,
  KCS_10342,
  KCS_10342_CORRECTED_BL,
  packingList,
  rng,
  type ShippingDocument,
} from '../src/documents/data';
import { expectedFields } from '../src/documents/expected';
import { extractionOf } from '../src/documents/extraction';
import {
  DEMO_INVOICES,
  expectedInvoiceFields,
  invoiceExtractionOf,
  invoiceGoldenSet,
  renderInvoiceHtml,
  type SupplierInvoiceDoc,
} from '../src/documents/invoices';
import { renderHtml } from '../src/documents/templates';
import { KNOWLEDGE_SOURCES } from '../src/demo/knowledge';

// `pnpm fixtures:documents`: renders the synthetic shipping documents (09-demo §2) to PDF with Chromium,
// makes the degraded scans with pdftoppm and sharp, and writes the golden cases for
// `document.extract.<type>` and `document.identify_type`, plus the KCS-10342 set used by the demo and
// the M6 gate. Existing PDFs are kept (recordings are keyed by file hashes): pass --force to re-render.

const force = process.argv.includes('--force');
const ROOT = new URL('../', import.meta.url).pathname;
const GOLDEN = join(ROOT, 'golden');
const COMMITTED = join(ROOT, 'committed');
const PER_TYPE = 25;

const docTypeOf = (d: ShippingDocument) =>
  d.kind === 'bill_of_lading' && d.title === 'SEA WAYBILL' ? 'sea_waybill' : d.kind;

function sets() {
  const n = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
  return {
    bill_of_lading: n(101, PER_TYPE).map((s, i) => billOfLading(s, i === 4 ? { degraded: 'skew' } : {})),
    air_waybill: n(201, PER_TYPE).map((s) => airWaybill(s)),
    commercial_invoice: [
      ...n(301, PER_TYPE - 3).map((s, i) => commercialInvoice(s, i === 5 ? { degraded: 'noise' } : {})),
      ...[0, 1, 2].map((i) => arabicInvoice(330 + i, i)),
    ],
    packing_list: n(401, PER_TYPE).map((s, i) => packingList(s, i === 6 ? { degraded: 'rotate90' } : {})),
    certificate_of_origin: [
      ...n(501, PER_TYPE - 3).map((s) => certificateOfOrigin(s)),
      ...[0, 1, 2].map((i) => arabicCertificate(530 + i, i)),
    ],
    arrival_notice: n(601, PER_TYPE).map((s) => arrivalNotice(s)),
    delivery_order: n(701, PER_TYPE).map((s) => deliveryOrder(s)),
  } satisfies Record<string, ShippingDocument[]>;
}

// Formatted like the rest of the repository, so `pnpm format:check` passes on generated files.
const write = async (path: string, value: unknown) =>
  writeFileSync(
    path,
    await format(JSON.stringify(value), { ...(await resolveConfig(path)), parser: 'json' }),
  );

function run(cmd: string, args: string[]) {
  execFileSync(cmd, args, { stdio: 'pipe' });
}

/** An image-only scan of the page: rasterised at 150 dpi, then skewed, rotated or noised (seeded noise). */
async function degrade(
  pdf: Uint8Array,
  mode: NonNullable<ShippingDocument['degraded']>,
): Promise<Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), 'marsa-scan-'));
  try {
    writeFileSync(join(dir, 'in.pdf'), pdf);
    run('pdftoppm', ['-r', '150', '-singlefile', '-png', join(dir, 'in.pdf'), join(dir, 'page')]);
    let image = sharp(join(dir, 'page.png')).flatten({ background: '#ffffff' }).grayscale();
    if (mode === 'skew') image = image.rotate(2.4, { background: '#ffffff' });
    if (mode === 'rotate90') image = image.rotate(90);
    if (mode === 'noise') image = image.blur(0.7).modulate({ brightness: 0.94 });
    const base = await image.png().toBuffer();
    const { width, height } = await sharp(base).metadata();
    // Speckle noise from a seeded generator, so the scan looks the same every time it is made.
    const r = rng(width! * 31 + height!);
    const noise = Buffer.alloc(width! * height!);
    const level = mode === 'noise' ? 70 : 35;
    for (let i = 0; i < noise.length; i++) noise[i] = 128 + Math.round((r.next() - 0.5) * level);
    const jpg = await sharp(base)
      .composite([
        {
          input: await sharp(noise, { raw: { width: width!, height: height!, channels: 1 } })
            .png()
            .toBuffer(),
          blend: 'overlay',
        },
      ])
      .jpeg({ quality: 72 })
      .toBuffer();
    const out = await PDFDocument.create();
    const embedded = await out.embedJpg(jpg);
    const pageOut = out.addPage([embedded.width * 0.48, embedded.height * 0.48]);
    pageOut.drawImage(embedded, { x: 0, y: 0, width: pageOut.getWidth(), height: pageOut.getHeight() });
    return out.save({ useObjectStreams: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A procedure page as plain printed text (headings, lists, paragraphs), for the OCR scans. */
function procedureHtml(text: string, rtl = false): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = text
    .split('\n')
    .map((line) =>
      line.startsWith('## ')
        ? `<h2>${esc(line.slice(3))}</h2>`
        : line.startsWith('# ')
          ? `<h1>${esc(line.slice(2))}</h1>`
          : line.startsWith('- ')
            ? `<li>${esc(line.slice(2))}</li>`
            : line.trim()
              ? `<p>${esc(line)}</p>`
              : '',
    )
    .join('');
  return `<html dir="${rtl ? 'rtl' : 'ltr'}"><body style="font-family: Arial, sans-serif; font-size: 15px; padding: 48px 56px; line-height: 1.5"><div style="font-size: 11px; color: #555">Kanzara Cargo Services · Operations manual</div>${body}</body></html>`;
}

const ARABIC_PROCEDURE = `# إجراءات استلام الشحنات المبردة
## قبل الوصول
يجب طلب سجل درجة الحرارة من الخط الملاحي قبل وصول السفينة بيومين.
## عند التفريغ
تُنقل الحاوية إلى ساحة التبريد خلال 4 ساعات من التفريغ.
## المسؤول
يتابع قسم العمليات كل شحنة مبردة حتى التسليم للعميل.`;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const rendered = new Map<string, Uint8Array>();
  const render = async (d: ShippingDocument | SupplierInvoiceDoc): Promise<Uint8Array> => {
    const cached = rendered.get(d.id);
    if (cached) return cached;
    await page.setContent(d.kind === 'supplier_invoice' ? renderInvoiceHtml(d) : renderHtml(d), {
      waitUntil: 'load',
    });
    let pdf: Uint8Array = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0', bottom: '0' },
    });
    if (d.degraded) pdf = await degrade(pdf, d.degraded);
    rendered.set(d.id, pdf);
    return pdf;
  };
  const pageCount = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount();
  const filePath = (dir: string) => join(dir, 'files', 'document.pdf');
  /** Writes the PDF unless it exists (keeps hashes stable); returns the bytes on disk. */
  const keep = async (dir: string, make: () => Promise<Uint8Array>): Promise<Uint8Array> => {
    const path = filePath(dir);
    if (existsSync(path) && !force) return new Uint8Array(readFileSync(path));
    mkdirSync(join(dir, 'files'), { recursive: true });
    const bytes = await make();
    writeFileSync(path, bytes);
    return bytes;
  };

  let written = 0;
  // document.extract.<type>
  for (const [kind, docs] of Object.entries(sets())) {
    for (const [i, d] of docs.entries()) {
      const dir = join(GOLDEN, `document.extract.${kind}`, `${String(i + 1).padStart(3, '0')}-${d.id}`);
      const pdf = await keep(dir, () => render(d));
      await write(join(dir, 'input.json'), { docType: docTypeOf(d), pageRange: [1, await pageCount(pdf)] });
      await write(join(dir, 'expected.json'), {
        fields: expectedFields(d),
        tags: [d.language, ...(d.degraded ? ['degraded', d.degraded] : [])],
      });
      written++;
    }
  }

  // document.identify_type: single documents of every type, and multi-document PDFs as shippers send them.
  const all = sets();
  const singles = Object.values(all).flatMap((docs) => [docs[0]!, docs[4]!, docs[docs.length - 1]!]);
  const combos: ShippingDocument[][] = [
    [all.bill_of_lading[1]!, all.packing_list[1]!, all.commercial_invoice[1]!, all.certificate_of_origin[1]!],
    [all.commercial_invoice[2]!, all.packing_list[2]!],
    [all.bill_of_lading[2]!, all.commercial_invoice[3]!],
    [all.arrival_notice[1]!, all.delivery_order[1]!],
    [all.packing_list[3]!, all.commercial_invoice[4]!, all.certificate_of_origin[3]!],
    [all.air_waybill[1]!, all.commercial_invoice[7]!, all.packing_list[8]!],
    [all.bill_of_lading[3]!, all.packing_list[4]!, all.commercial_invoice[8]!],
    [all.certificate_of_origin[22]!, all.commercial_invoice[22]!],
    [all.delivery_order[2]!, all.arrival_notice[2]!, all.bill_of_lading[5]!],
  ];
  const identify: Array<{ id: string; docs: ShippingDocument[] }> = [
    ...singles.map((d) => ({ id: d.id, docs: [d] })),
    ...combos.map((docs, i) => ({ id: `multi-${i + 1}`, docs })),
  ];
  for (const [i, c] of identify.entries()) {
    const dir = join(GOLDEN, 'document.identify_type', `${String(i + 1).padStart(3, '0')}-${c.id}`);
    const starts: number[] = [];
    const pdf = await keep(dir, async () => {
      const merged = await PDFDocument.create();
      for (const d of c.docs) {
        const src = await PDFDocument.load(await render(d));
        for (const p of await merged.copyPages(src, src.getPageIndices())) merged.addPage(p);
      }
      return merged.save({ useObjectStreams: false });
    });
    let at = 1;
    for (const d of c.docs) {
      starts.push(at);
      at += await pageCount(await render(d));
    }
    await write(join(dir, 'input.json'), {
      filename: `${c.id}.pdf`,
      emailSubject: null,
      pageCount: await pageCount(pdf),
    });
    await write(join(dir, 'expected.json'), {
      fields: {
        'documents.*.docType': { value: c.docs.map(docTypeOf), scorer: 'setMatch', critical: true },
        'documents.*.pageStart': { value: starts, scorer: 'setMatch' },
      },
      tags:
        c.docs.length > 1 ? ['multi'] : [c.docs[0]!.language, ...(c.docs[0]!.degraded ? ['degraded'] : [])],
    });
    written++;
  }

  // The KCS-10342 set (demo and M6 gate): draft B/L with 18,400 kg, packing list and invoice with 18,040.
  const kcsDir = join(COMMITTED, 'kcs-10342');
  mkdirSync(kcsDir, { recursive: true });
  for (const [name, d] of [
    ['draft-bill-of-lading.pdf', KCS_10342.bl],
    ['packing-list.pdf', KCS_10342.packingList],
    ['commercial-invoice.pdf', KCS_10342.invoice],
    ['draft-bill-of-lading-corrected.pdf', KCS_10342_CORRECTED_BL],
  ] as const) {
    const path = join(kcsDir, name);
    if (!existsSync(path) || force) writeFileSync(path, await render(d));
    // The extraction a careful reader returns, with quotes from the PDF's own text (the demo seed uses it).
    const pageTexts = execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' })
      .split('\f')
      .filter((p) => p.trim());
    await write(join(kcsDir, name.replace('.pdf', '.extraction.json')), extractionOf(d, pageTexts));
    await write(join(kcsDir, name.replace('.pdf', '.expected.json')), {
      docType: docTypeOf(d),
      fields: expectedFields(d),
    });
  }

  // invoice.extract (10-testing §4.1: 30 cases) and the demo invoices with their extractions (M7).
  for (const [i, d] of invoiceGoldenSet().entries()) {
    const dir = join(GOLDEN, 'invoice.extract', `${String(i + 1).padStart(3, '0')}-${d.id}`);
    await keep(dir, () => render(d));
    await write(join(dir, 'input.json'), { emailContext: null, knownSuppliers: [] });
    await write(join(dir, 'expected.json'), {
      fields: expectedInvoiceFields(d),
      tags: [d.language, d.documentKind, ...(d.degraded ? ['degraded', d.degraded] : [])],
    });
    written++;
  }
  const invoiceDir = join(COMMITTED, 'invoices');
  mkdirSync(invoiceDir, { recursive: true });
  for (const d of Object.values(DEMO_INVOICES)) {
    const path = join(invoiceDir, `${d.id}.pdf`);
    if (!existsSync(path) || force) writeFileSync(path, await render(d));
    const text = execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' });
    await write(join(invoiceDir, `${d.id}.extraction.json`), invoiceExtractionOf(d, text));
  }

  // The three as one file, as the shipper's email in demo scenario 3 sends them (09-demo §4).
  const merged = join(kcsDir, 'documents.pdf');
  if (!existsSync(merged) || force) {
    const out = await PDFDocument.create();
    for (const name of ['draft-bill-of-lading.pdf', 'packing-list.pdf', 'commercial-invoice.pdf']) {
      const src = await PDFDocument.load(readFileSync(join(kcsDir, name)));
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    }
    writeFileSync(merged, await out.save({ useObjectStreams: false }));
  }

  // document.ocr_text: scanned procedure pages with no text layer (Knowledge Officer ingestion).
  const scan = async (html: string, mode: 'skew' | 'noise' | 'rotate90' = 'skew') => {
    await page.setContent(html, { waitUntil: 'load' });
    const pdf: Uint8Array = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0', bottom: '0' },
    });
    return degrade(pdf, mode);
  };
  const source = (key: string) => KNOWLEDGE_SOURCES.find((k) => k.key === key)!.text;
  const ocr: Array<{ id: string; pages: () => Promise<Uint8Array[]>; facts: string[]; language: string }> = [
    {
      id: 'hazardous-ksa',
      pages: async () => [await scan(procedureHtml(source('sop-hazardous-ksa')))],
      facts: ['72 hours', 'MSDS'],
      language: 'en',
    },
    {
      id: 'reefer-noisy',
      pages: async () => [await scan(procedureHtml(source('sop-reefer-pti')), 'noise')],
      facts: ['-18', '48 hours'],
      language: 'en',
    },
    {
      id: 'arabic-reefer',
      pages: async () => [await scan(procedureHtml(ARABIC_PROCEDURE, true))],
      facts: ['درجة الحرارة', '4'],
      // The page header is in English: an Arabic page with one English line is mixed.
      language: 'mixed',
    },
    {
      id: 'two-pages',
      pages: async () => [
        await scan(procedureHtml(source('sop-batha'))),
        await scan(procedureHtml(source('sop-do-release'))),
      ],
      facts: ['Batha', 'free time'],
      language: 'en',
    },
  ];
  for (const [i, c] of ocr.entries()) {
    const dir = join(GOLDEN, 'document.ocr_text', `${String(i + 1).padStart(3, '0')}-${c.id}`);
    const pdf = await keep(dir, async () => {
      const merged = await PDFDocument.create();
      for (const one of await c.pages()) {
        const src = await PDFDocument.load(one);
        for (const p of await merged.copyPages(src, src.getPageIndices())) merged.addPage(p);
      }
      return merged.save({ useObjectStreams: false });
    });
    const pages = await pageCount(pdf);
    await write(join(dir, 'input.json'), { filename: `${c.id}.pdf`, fromPage: 1, toPage: pages });
    await write(join(dir, 'expected.json'), {
      fields: {
        'pages#facts': { value: c.facts, scorer: 'contains', critical: true },
        'pages.0.language': { value: c.language, scorer: 'exact', critical: true },
      },
      tags: [c.language, pages > 1 ? 'multi_page' : 'single_page'],
    });
    written++;
  }

  await browser.close();
  process.stdout.write(`document fixtures: ${written} golden cases, KCS-10342 set in committed/kcs-10342\n`);
}

await main();
