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
    .replace(/[→›]/g, '>')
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
  // Words over as many lines as they need; a word wider than the column (an email address) is broken.
  const wrap = (s: string, width: number, size: number, font: PDFFont = regular): string[] => {
    const lines: string[] = [];
    let line = '';
    for (const word of pdfText(s).split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  };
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
    const lines = wrap(line, A4L.w - 2 * M - 10, 10.5);
    ensure(lines.length * 14 + 4);
    lines.forEach((l, i) => {
      draw(i === 0 ? `- ${l}` : l, i === 0 ? M : M + 8, 10.5);
      y -= 14;
    });
    y -= 4;
  }
  y -= 12;

  // (b) What Marsa would have quoted.
  const SIZE = 8.5;
  const LEAD = 11;
  const cols = [
    { label: 'Date', x: M, w: 36 },
    { label: 'Customer', x: M + 40, w: 127, wrap: true },
    { label: 'Lane', x: M + 171, w: 110, wrap: true },
    { label: 'Shipment', x: M + 285, w: 56 },
    { label: 'You sent', x: M + 345, w: 72, right: true },
    { label: 'Marsa drafted', x: M + 421, w: 76, right: true },
    { label: 'Margin', x: M + 501, w: 64, right: true },
    { label: 'Marsa vs you', x: M + 569, w: 96, right: true },
    { label: 'Your reply', x: M + 669, w: 54, right: true },
    { label: "Marsa's", x: M + 727, w: 34, right: true },
  ];
  const tableHeader = () => {
    for (const c of cols)
      if (c.right) right(c.label, c.x + c.w, SIZE, bold, MUTED);
      else draw(c.label, c.x, SIZE, bold, MUTED, c.w);
    y -= 14;
    rule();
    y -= 6;
  };
  heading(
    'What Marsa would have quoted',
    'Each request as it arrived, priced the way Marsa prices: your rates, your margins, in code. Compared with the first quote you sent in the same thread, in its currency.',
  );
  tableHeader();
  for (const r of input.rows) {
    const cells = [
      r.date,
      r.customer,
      r.lane,
      r.shipment,
      r.sent,
      r.marsa,
      r.margin,
      r.difference,
      r.theirTime,
      r.marsaTime,
    ];
    const wrapped = cells.map((text, i) => (cols[i]!.wrap ? wrap(text, cols[i]!.w, SIZE) : [text]));
    const height = Math.max(...wrapped.map((l) => l.length)) * LEAD + 4;
    ensure(height, tableHeader);
    // Only a real gap is marked: within 5% of what was sent reads as the same answer.
    const gap = r.differencePercent !== null && Math.abs(r.differencePercent) > 5;
    wrapped.forEach((lines, i) => {
      const c = cols[i]!;
      const color = i === 7 && gap ? ACCENT : INK;
      const top = y;
      lines.forEach((line) => {
        if (c.right) right(fit(line, c.w, SIZE, regular), c.x + c.w, SIZE, regular, color);
        else draw(line, c.x, SIZE, regular, color, c.w);
        y -= LEAD;
      });
      y = top;
    });
    y -= height;
  }
  if (input.rows.length === 0) {
    draw('No quote requests were found in these emails.', M, 10, regular, MUTED);
    y -= 16;
  }
  y -= 10;

  // Why Marsa did not price a request: the hand-over reason, or what it asked the customer for.
  const notes = input.rows.filter((r) => r.note);
  if (notes.length > 0) {
    heading('Why Marsa did not price', 'A request Marsa did not price says what stopped it.');
    for (const r of notes) {
      const lines = wrap(`${r.date} - ${r.customer} - ${r.lane}: ${r.note}`, A4L.w - 2 * M - 10, 9);
      ensure(lines.length * 12 + 3);
      lines.forEach((l, i) => {
        draw(l, i === 0 ? M : M + 8, 9);
        y -= 12;
      });
      y -= 3;
    }
    y -= 10;
  }

  // (a) Your rate book.
  heading(
    'Your rate book',
    'Every price seen in the emails, by lane. A price is used for quoting only after you confirm it.',
  );
  for (const lane of input.book) {
    ensure(40);
    const title = `${lane.title} · ${lane.modeText}`;
    draw(title, M, 10.5, bold);
    if (lane.marginText)
      draw(lane.marginText, M + bold.widthOfTextAtSize(pdfText(title), 10.5) + 10, 9.5, regular, MUTED);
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
    y -= 12;
  }
  if (input.book.length === 0) draw('No prices were found in these emails.', M, 10, regular, MUTED);
  return doc.save();
}
