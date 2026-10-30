import type { RateBookLane, ShadowRow, ShadowSummary } from '@marsa/core/shadow';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

// The shadow-run report as one PDF (M14 §5), through the same path as the statement of account: pdf-lib
// and the standard fonts, the kit's ink and muted greys, no gradients. (a) "Your rate book", (b) "What
// Marsa would have quoted", (c) a plain summary first. Every figure was computed by code before this.
// Standard fonts cover Latin text only (B61): Arabic names are dropped to their Latin parts.

const A4L = { w: 841.89, h: 595.28 };
const M = 40;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.43, 0.46);
const LINE = rgb(0.86, 0.86, 0.83);
const ACCENT = rgb(0.95, 0.42, 0.23);

function pdfText(text: string): string {
  return text
    .replace(/→/g, '>')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface ShadowReportInput {
  company: string;
  periodText: string;
  generatedText: string;
  summary: ShadowSummary;
  book: RateBookLane[];
  rows: ShadowRow[];
}

export async function shadowReportPdf(input: ShadowReportInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`Shadow run - ${input.company}`));
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([A4L.w, A4L.h]);
  let y = A4L.h - M;
  // Too long for its column: cut, with ".." to show it was.
  const fit = (s: string, width: number, size: number, font: PDFFont) => {
    const t = pdfText(s);
    if (font.widthOfTextAtSize(t, size) <= width) return t;
    let cut = t;
    while (cut.length > 1 && font.widthOfTextAtSize(`${cut}..`, size) > width) cut = cut.slice(0, -1);
    return `${cut.trimEnd()}..`;
  };
  const draw = (
    s: string,
    x: number,
    size: number,
    font: PDFFont = regular,
    color = INK,
    width = A4L.w - M - x,
  ) => page.drawText(fit(s, width, size, font), { x, y: y - size, size, font, color });
  const right = (s: string, xRight: number, size: number, font: PDFFont = regular, color = INK) => {
    const t = pdfText(s);
    page.drawText(t, { x: xRight - font.widthOfTextAtSize(t, size), y: y - size, size, font, color });
  };
  const rule = () => {
    page.drawLine({ start: { x: M, y }, end: { x: A4L.w - M, y }, thickness: 0.5, color: LINE });
  };
  const ensure = (needed: number, header?: () => void) => {
    if (y - needed < M) {
      page = doc.addPage([A4L.w, A4L.h]);
      y = A4L.h - M;
      header?.();
    }
  };
  const heading = (title: string, sub: string) => {
    ensure(60);
    draw(title, M, 15, bold);
    y -= 22;
    draw(sub, M, 9.5, regular, MUTED);
    y -= 20;
  };

  // Title and summary.
  draw(input.company, M, 18, bold);
  y -= 26;
  draw(`Shadow run · ${input.periodText}`, M, 11, regular, MUTED);
  right(input.generatedText, A4L.w - M, 9.5, regular, MUTED);
  y -= 26;
  heading(
    'Summary',
    'Read from your past emails. Nothing was sent; every number below is computed, not guessed.',
  );
  for (const line of input.summary.lines) {
    ensure(18);
    draw(`- ${line}`, M, 10.5);
    y -= 17;
  }
  y -= 12;

  // (b) What Marsa would have quoted.
  const cols = [
    { label: 'Date', x: M, w: 46 },
    { label: 'Customer', x: M + 50, w: 128 },
    { label: 'Lane', x: M + 182, w: 170 },
    { label: 'You sent', x: M + 356, w: 92, right: true },
    { label: 'Marsa drafted', x: M + 452, w: 118, right: true },
    { label: 'Difference', x: M + 574, w: 74, right: true },
    { label: 'Your reply', x: M + 652, w: 60, right: true },
    { label: 'Marsa', x: M + 716, w: 45, right: true },
  ];
  const tableHeader = () => {
    for (const c of cols)
      if (c.right) right(c.label, c.x + c.w, 8.5, bold, MUTED);
      else draw(c.label, c.x, 8.5, bold, MUTED, c.w);
    y -= 14;
    rule();
    y -= 6;
  };
  heading(
    'What Marsa would have quoted',
    'Each request as it arrived, priced the way Marsa prices: your rates, your margins, in code.',
  );
  tableHeader();
  for (const r of input.rows) {
    ensure(16, tableHeader);
    const cells = [r.date, r.customer, r.lane, r.sent, r.marsa, r.difference, r.theirTime, r.marsaTime];
    cells.forEach((text, i) => {
      const c = cols[i]!;
      const color = i === 5 && r.differenceMinor !== null && r.differenceMinor !== 0 ? ACCENT : INK;
      if (c.right) right(fit(text, c.w, 9, regular), c.x + c.w, 9, regular, color);
      else draw(text, c.x, 9, regular, color, c.w);
    });
    y -= 15;
  }
  if (input.rows.length === 0) {
    draw('No quote requests were found in these emails.', M, 10, regular, MUTED);
    y -= 16;
  }
  y -= 14;

  // (a) Your rate book.
  heading(
    'Your rate book',
    'Every price seen in the emails, by lane. A price is used for quoting only after you confirm it.',
  );
  for (const lane of input.book) {
    ensure(40);
    draw(`${lane.title} · ${lane.modeText}`, M, 10.5, bold);
    y -= 16;
    for (const row of lane.rows) {
      ensure(14);
      draw(row.kind, M + 10, 9, regular, MUTED, 44);
      draw(row.party, M + 58, 9, regular, INK, 200);
      draw(row.price, M + 262, 9, bold, INK, 150);
      draw(row.date, M + 416, 9, regular, MUTED, 60);
      draw(row.validity, M + 480, 9, regular, MUTED, 120);
      y -= 13;
    }
    y -= 8;
  }
  if (input.book.length === 0) draw('No prices were found in these emails.', M, 10, regular, MUTED);
  return doc.save();
}
