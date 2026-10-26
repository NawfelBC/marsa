import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import {
  AL_FAJR_TENDER,
  alFajrLanes,
  SYNTHETIC_TENDER,
  syntheticAirLanes,
  syntheticSeaLanes,
  type FixtureLane,
} from '../src/demo/tender';

// `pnpm --filter @marsa/fixtures tenders`: writes the tender workbooks (09 §1.7, 02 §3.12 acceptance)
// in a customer's own layout: a merged title and instructions, a styled header with the columns to fill
// in yellow, a hidden internal column, a hidden withdrawn row and a formula column that must survive.

const OUT = join(new URL('../', import.meta.url).pathname, 'committed', 'tenders');
const FIXED = new Date('2026-10-20T08:00:00Z');

const YELLOW = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFF2CC' } };
const GREY = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFD9D9D9' } };
const thin = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };

function book(): ExcelJS.Workbook {
  const b = new ExcelJS.Workbook();
  b.creator = 'Procurement';
  b.created = FIXED;
  b.modified = FIXED;
  return b;
}

function header(ws: ExcelJS.Worksheet, rowNumber: number, toFill: number[]) {
  ws.getRow(rowNumber).eachCell((c, n) => {
    c.font = { bold: true };
    c.fill = toFill.includes(n - 1) ? YELLOW : GREY;
    c.border = border;
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  ws.getRow(rowNumber).height = 32;
}

function seaSheet(
  ws: ExcelJS.Worksheet,
  lanes: FixtureLane[],
  title: string,
  instructions: string,
  headers: readonly string[],
) {
  ws.addRow([title]);
  ws.mergeCells(1, 1, 1, headers.length);
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.addRow([instructions]);
  ws.mergeCells(2, 1, 2, headers.length);
  ws.addRow([]);
  ws.addRow([...headers]);
  header(ws, 4, [7, 8, 9]);
  lanes.forEach((l, i) => {
    const r = 5 + i;
    ws.addRow([
      `L${String(i + 1).padStart(3, '0')}`,
      l.origin,
      l.originCountry,
      l.destination,
      `CC-${100 + (i % 7)}`,
      l.equipment,
      l.volume,
      null,
      null,
      null,
      l.comments,
      { formula: `IF(H${r}="","",H${r}*G${r})` },
    ]);
    const row = ws.getRow(r);
    row.getCell(8).numFmt = '#,##0';
    row.getCell(12).numFmt = '#,##0';
    row.eachCell({ includeEmpty: true }, (c) => (c.border = border));
  });
  // A lane withdrawn by the buyer: hidden, so it is neither priced nor filled.
  const hidden = ws.addRow([
    'L999',
    'Izmir',
    'Turkey',
    'Jebel Ali',
    'CC-100',
    "20'GP",
    2,
    null,
    null,
    null,
    'Withdrawn',
  ]);
  hidden.hidden = true;
  ws.getColumn(5).hidden = true;
  [9, 16, 16, 16, 10, 14, 14, 14, 12, 14, 28, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.views = [{ state: 'frozen', ySplit: 4 }];
}

async function alFajr(): Promise<Buffer> {
  const b = book();
  const ws = b.addWorksheet(AL_FAJR_TENDER.sheet);
  seaSheet(ws, alFajrLanes(), AL_FAJR_TENDER.title, AL_FAJR_TENDER.instructions, AL_FAJR_TENDER.headers);
  // A notes sheet the buyer always adds: not a lane sheet.
  const notes = b.addWorksheet('Instructions');
  notes.addRow(['Fill in the yellow columns only. Do not change the lane IDs.']);
  notes.addRow(['Rates must be valid until 31 December 2027.']);
  return Buffer.from(await b.xlsx.writeBuffer());
}

async function synthetic(): Promise<Buffer> {
  const b = book();
  seaSheet(
    b.addWorksheet(SYNTHETIC_TENDER.seaSheet),
    syntheticSeaLanes(),
    'Synthetic tender - sea',
    'All-in ocean freight in USD per container.',
    AL_FAJR_TENDER.headers,
  );
  const air = b.addWorksheet(SYNTHETIC_TENDER.airSheet);
  const headers = [
    'Origin Airport',
    'Destination Airport',
    'Country',
    ...SYNTHETIC_TENDER.airBands,
    'Currency',
  ];
  air.addRow(headers);
  header(
    air,
    1,
    SYNTHETIC_TENDER.airBands.map((_, i) => 3 + i),
  );
  for (const l of syntheticAirLanes()) {
    const row = air.addRow([l.origin, l.destination, l.country, null, null, null, null, null, 'AED']);
    for (let c = 4; c < 4 + SYNTHETIC_TENDER.airBands.length; c++) row.getCell(c).numFmt = '0.00';
  }
  [16, 22, 14, 10, 10, 10, 10, 10, 10].forEach((w, i) => (air.getColumn(i + 1).width = w));
  return Buffer.from(await b.xlsx.writeBuffer());
}

// Existing files are kept (a zip's timestamps change every run): pass --force to write them again.
const force = process.argv.includes('--force');
mkdirSync(OUT, { recursive: true });
for (const [name, make] of [
  [AL_FAJR_TENDER.filename, alFajr],
  [SYNTHETIC_TENDER.filename, synthetic],
] as const) {
  const path = join(OUT, name);
  if (force || !existsSync(path)) writeFileSync(path, await make());
}
console.log(
  `Tenders: ${AL_FAJR_TENDER.filename} (${alFajrLanes().length} lanes), ${SYNTHETIC_TENDER.filename} (${syntheticSeaLanes().length + syntheticAirLanes().length} lanes)`,
);
