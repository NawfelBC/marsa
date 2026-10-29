import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ReportView } from '@/app/app/reports/_lib/view';

// "Download PDF" (02 §2.12): the same content as the Reports page on A4, in English. The standard PDF
// fonts cover Latin text only, so arrows and dashes are written plainly; an Arabic PDF needs an embedded
// Arabic font and shaping (deferred, B61).

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.43, 0.46);
const ACCENT = rgb(0.95, 0.42, 0.23);

/** Only characters the standard fonts can encode. */
export function pdfText(text: string): string {
  return text
    .replace(/→/g, '->')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of pdfText(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function reportPdf(
  view: ReportView,
  input: { company: string; kind: 'week' | 'month' },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`${input.company} · ${view.label}`));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const ensure = (needed: number) => {
    if (y - needed < M) {
      page = doc.addPage([A4.w, A4.h]);
      y = A4.h - M;
    }
  };
  const text = (
    s: string,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number } = {},
  ) => {
    const size = opts.size ?? 10;
    ensure(size + 4);
    page.drawText(pdfText(s), {
      x: opts.x ?? M,
      y: y - size,
      size,
      font: opts.font ?? regular,
      color: opts.color ?? INK,
    });
    y -= size + 6;
  };
  const para = (s: string, size = 10, color = INK) => {
    for (const l of wrap(s, regular, size, A4.w - 2 * M)) text(l, { size, color });
    y -= 4;
  };

  text(`${input.kind === 'week' ? 'Weekly' : 'Monthly'} results · written by your Chief of Staff`, {
    size: 9,
    color: MUTED,
  });
  text(view.label, { size: 20, font: bold });
  text(input.company, { size: 10, color: MUTED });
  y -= 10;
  // The three headline figures.
  const cols = [
    [view.tasks, 'tasks handled by the crew'],
    [view.reply, 'median first reply to quote requests'],
    [view.caught, 'in errors caught before payment'],
  ] as const;
  ensure(50);
  cols.forEach(([value, label], i) => {
    const x = M + i * ((A4.w - 2 * M) / 3);
    page.drawText(pdfText(value), { x, y: y - 24, size: 22, font: bold, color: i === 2 ? ACCENT : INK });
    page.drawText(pdfText(label), { x, y: y - 40, size: 9, font: regular, color: MUTED });
  });
  y -= 60;

  text('Tasks per day', { size: 11, font: bold });
  const chartH = 90;
  ensure(chartH + 30);
  const slot = (A4.w - 2 * M) / Math.max(1, view.bars.length);
  view.bars.forEach((b, i) => {
    const h = Math.max(1, (b.percent / 100) * chartH);
    const x = M + i * slot + slot * 0.15;
    page.drawRectangle({
      x,
      y: y - chartH,
      width: slot * 0.7,
      height: h,
      color: ACCENT,
      opacity: b.top ? 1 : 0.6,
    });
    if (view.bars.length <= 7) {
      page.drawText(pdfText(b.value), { x, y: y - chartH + h + 3, size: 8, font: regular, color: INK });
    }
    page.drawText(pdfText(b.label), { x, y: y - chartH - 12, size: 7, font: regular, color: MUTED });
  });
  y -= chartH + 26;

  text('By crew member', { size: 11, font: bold });
  for (const c of view.crew) {
    ensure(16);
    page.drawText(pdfText(c.name), { x: M, y: y - 10, size: 10, font: regular, color: INK });
    page.drawText(pdfText(c.value), {
      x: A4.w - M - bold.widthOfTextAtSize(c.value, 10),
      y: y - 10,
      size: 10,
      font: bold,
      color: INK,
    });
    y -= 16;
  }
  y -= 8;

  if (view.table.length) {
    text('Before and after Marsa', { size: 11, font: bold });
    if (view.baselineText)
      text(`"Before" = measured during your diagnostic, ${view.baselineText}`, { size: 8, color: MUTED });
    for (const r of view.table) {
      ensure(16);
      page.drawText(pdfText(r.label), { x: M, y: y - 10, size: 9.5, font: regular, color: INK });
      page.drawText(pdfText(r.before), { x: M + 260, y: y - 10, size: 9.5, font: regular, color: MUTED });
      page.drawText(pdfText(r.now), { x: M + 350, y: y - 10, size: 9.5, font: bold, color: INK });
      if (r.change)
        page.drawText(pdfText(r.change), { x: M + 420, y: y - 10, size: 9.5, font: regular, color: ACCENT });
      y -= 16;
    }
    y -= 8;
  }

  if (view.narrative) {
    text('From your Chief of Staff', { size: 11, font: bold });
    para(view.narrative.en.headline, 11);
    for (const p of view.narrative.en.paragraphs) para(p, 10, MUTED);
  }
  return doc.save();
}
