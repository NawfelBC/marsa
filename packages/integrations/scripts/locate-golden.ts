import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evidenceQuotes, rotateBox, type FieldBox } from '@marsa/core/xray';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { locateInPdf } from '../src/files/locate';

// Field locations of the committed demo documents, and the document.locate_fields golden set
// (FEATURES-WOW §3): committed text PDFs turned into image-only
// scans, so the model has only the picture, while the truth comes from the original's text layer (exact
// and independent of any model). Run: pnpm --filter @marsa/integrations locate:golden [--force]. Needs
// pdftoppm; existing golden cases are kept unless --force (then re-record the suite).

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures');
const OUT = join(FIXTURES, 'golden', 'document.locate_fields');

const CASES: Array<{
  id: string;
  pdf: string;
  extraction: string;
  docType: string;
  mode: 'noise' | 'rotate90';
  /** A phrase that is not on the page: the model must say so, not guess. */
  absent?: string;
}> = [
  {
    id: '001-kcs-bill-of-lading',
    pdf: 'kcs-10342/draft-bill-of-lading.pdf',
    extraction: 'kcs-10342/draft-bill-of-lading.extraction.json',
    docType: 'bill_of_lading',
    mode: 'noise',
    absent: 'FREIGHT PREPAID AS ARRANGED IN SINGAPORE',
  },
  {
    id: '002-kcs-packing-list',
    pdf: 'kcs-10342/packing-list.pdf',
    extraction: 'kcs-10342/packing-list.extraction.json',
    docType: 'packing_list',
    mode: 'noise',
  },
  {
    id: '003-kcs-invoice',
    pdf: 'kcs-10342/commercial-invoice.pdf',
    extraction: 'kcs-10342/commercial-invoice.extraction.json',
    docType: 'commercial_invoice',
    mode: 'noise',
  },
  {
    id: '004-supplier-invoice',
    pdf: 'invoices/inv-20931.pdf',
    extraction: 'invoices/inv-20931.extraction.json',
    docType: 'supplier_invoice',
    mode: 'noise',
  },
  {
    id: '005-bill-of-lading-sideways',
    pdf: 'kcs-10342/draft-bill-of-lading-corrected.pdf',
    extraction: 'kcs-10342/draft-bill-of-lading.extraction.json',
    docType: 'bill_of_lading',
    mode: 'rotate90',
  },
];

/** Image-only copy of page 1 at the same page size: 150 dpi, light blur and speckle, or turned 90°. */
async function scan(pdf: Uint8Array, mode: 'noise' | 'rotate90'): Promise<Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), 'marsa-locate-'));
  try {
    writeFileSync(join(dir, 'in.pdf'), pdf);
    execFileSync('pdftoppm', [
      '-r',
      '150',
      '-f',
      '1',
      '-l',
      '1',
      '-singlefile',
      '-png',
      join(dir, 'in.pdf'),
      join(dir, 'p'),
    ]);
    let image = sharp(join(dir, 'p.png')).flatten({ background: '#ffffff' }).grayscale();
    image = mode === 'rotate90' ? image.rotate(90) : image.blur(0.6).modulate({ brightness: 0.95 });
    const jpg = await image.jpeg({ quality: 74 }).toBuffer();
    const out = await PDFDocument.create();
    const embedded = await out.embedJpg(jpg);
    // 150 dpi back to points (72 per inch): the page keeps its size, so the true boxes stay put.
    const page = out.addPage([(embedded.width * 72) / 150, (embedded.height * 72) / 150]);
    page.drawImage(embedded, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
    return out.save({ useObjectStreams: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** [x0, y0, x1, y1] 0–1 as the model writes it: [ymin, xmin, ymax, xmax] on a 0–1000 grid. */
const toGrid = (b: FieldBox['box']) => [b[1], b[0], b[3], b[2]].map((v) => Math.round(v * 1000));

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** The committed demo documents' field locations, as the Documentation Officer stores them (the seed reads these). */
const COMMITTED_LOCATIONS = [
  ['kcs-10342/draft-bill-of-lading.pdf', 'kcs-10342/draft-bill-of-lading.extraction.json'],
  ['kcs-10342/packing-list.pdf', 'kcs-10342/packing-list.extraction.json'],
  ['kcs-10342/commercial-invoice.pdf', 'kcs-10342/commercial-invoice.extraction.json'],
  [
    'kcs-10342/draft-bill-of-lading-corrected.pdf',
    'kcs-10342/draft-bill-of-lading-corrected.extraction.json',
  ],
] as const;

async function main() {
  for (const [pdf, extraction] of COMMITTED_LOCATIONS) {
    const quotes = evidenceQuotes(JSON.parse(readFileSync(join(FIXTURES, 'committed', extraction), 'utf8')));
    const { boxes } = await locateInPdf(
      new Uint8Array(readFileSync(join(FIXTURES, 'committed', pdf))),
      quotes.map((q) => ({ key: q.quote, text: q.quote, page: q.page })),
    );
    // Rounded to 4 places: stable diffs, still well under a pixel on any screen.
    const round = (v: number) => Math.round(v * 10_000) / 10_000;
    const locations = Object.fromEntries([...boxes].map(([k, b]) => [k, { ...b, box: b.box.map(round) }]));
    writeFileSync(join(FIXTURES, 'committed', pdf.replace('.pdf', '.locations.json')), json(locations));
    console.log(`${pdf}: ${boxes.size} of ${quotes.length} quotes located`);
  }

  for (const c of CASES) {
    const source = readFileSync(join(FIXTURES, 'committed', c.pdf));
    const extraction = JSON.parse(readFileSync(join(FIXTURES, 'committed', c.extraction), 'utf8')) as unknown;
    // First-page quotes the text layer can place exactly; a short quote ("DRAFT") is too ambiguous to score.
    // A phrase printed twice on the page ("42 BUNDLES" in the heading and the table) has no single truth.
    const text = execFileSync('pdftotext', ['-f', '1', '-l', '1', join(FIXTURES, 'committed', c.pdf), '-'], {
      encoding: 'utf8',
    })
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const once = (q: string) => text.split(q.replace(/\s+/g, ' ').toLowerCase()).length === 2;
    const quotes = evidenceQuotes(extraction).filter(
      (q) => (q.page ?? 1) === 1 && q.quote.length >= 6 && once(q.quote),
    );
    const { boxes } = await locateInPdf(
      new Uint8Array(source),
      quotes.map((q) => ({ key: q.quote, text: q.quote, page: 1 })),
    );
    const located = quotes.filter((q) => boxes.get(q.quote)?.page === 1).slice(0, 10);
    const fields = [
      ...located.map((q, i) => ({ key: String(i), quote: q.quote, page: 1 })),
      ...(c.absent ? [{ key: String(located.length), quote: c.absent, page: 1 }] : []),
    ];
    const dir = join(OUT, c.id);
    // A scan's bytes change on every render (PDF dates), and recordings are keyed by them: keep a case.
    if (existsSync(join(dir, 'expected.json')) && !process.argv.includes('--force')) continue;
    mkdirSync(join(dir, 'files'), { recursive: true });
    writeFileSync(join(dir, 'files', 'document.pdf'), await scan(new Uint8Array(source), c.mode));
    writeFileSync(join(dir, 'input.json'), json({ docType: c.docType, fields }));
    const expected: Record<string, unknown> = {};
    located.forEach((q, i) => {
      // sharp turns the scan clockwise; the truth is the box on the page as it is shown.
      const box = boxes.get(q.quote)!.box;
      const shown = c.mode === 'rotate90' ? rotateBox(box, 90) : box;
      // On a sideways page the model's boxes drift: the answer must drop them ("location not found").
      expected[`fields.${i}.box`] = {
        value: c.mode === 'rotate90' ? null : toGrid(shown),
        scorer: 'box',
        critical: true,
      };
    });
    expected.rotatedPages = { value: c.mode === 'rotate90' ? [1] : [], scorer: 'exact', critical: true };
    if (c.absent) expected[`fields.${located.length}.box`] = { value: null, scorer: 'box', critical: true };
    writeFileSync(
      join(dir, 'expected.json'),
      json({ fields: expected, tags: [c.mode === 'rotate90' ? 'sideways' : 'scan', c.docType] }),
    );
    console.log(`${c.id}: ${located.length} fields${c.absent ? ' + 1 absent' : ''}`);
  }
}

await main();
