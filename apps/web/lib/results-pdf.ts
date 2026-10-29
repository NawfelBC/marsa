import 'server-only';
import { formatMoney } from '@marsa/core/format';
import { durationText } from '@marsa/core/reports';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ResultsData } from '@/app/app/results/load';
import { pdfText } from './report-pdf';

// Results' "Download PDF" (FEATURES-WOW §4): the page's figures on one A4 page, in English, with the
// standard PDF fonts (Latin only, like the weekly report's PDF).

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.43, 0.46);

export async function resultsPdf(r: ResultsData, company: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`${company} · Results · ${r.label}`));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const line = (s: string, size = 10, font = regular, color = INK) => {
    page.drawText(pdfText(s), { x: M, y: y - size, size, font, color });
    y -= size + 7;
  };
  line(company, 9, regular, MUTED);
  line('What your crew gave back', 20, bold);
  line(r.label, 10, regular, MUTED);
  y -= 10;
  line(`${r.tasks.toLocaleString('en-US')} tasks handled by the crew`, 13, bold);
  line(`${formatMoney(r.overcharges, r.currency)} in errors caught before payment`, 13, bold);
  if (r.unbilled > 0)
    line(`${formatMoney(r.unbilled, r.currency)} of costs found not billed to customers`, 11);
  if (r.reply.medianSeconds !== null)
    line(
      `Median first reply to a quote: ${durationText(r.reply.medianSeconds)}${r.reply.baseline ? ` (before Marsa: ${r.reply.baseline.before})` : ''}`,
      11,
    );
  y -= 10;
  line('Win rate by reply speed', 12, bold);
  for (const b of r.buckets)
    line(
      `${b.label}: ${b.rate === null ? 'no quotes' : `${Math.round(b.rate * 100)}%`} (${b.won} won, ${b.lost} lost)`,
    );
  if (r.callout) line(r.callout);
  y -= 10;
  line('Tasks by crew member', 12, bold);
  for (const s of r.shares) line(`${s.label}: ${s.tasks.toLocaleString('en-US')} (${s.percent}%)`);
  y -= 10;
  line('Biggest catches', 12, bold);
  for (const c of r.catches)
    line(`${formatMoney(c.amountMinor, r.currency)} · ${c.title ?? c.caption} · ${c.status ?? ''}`);
  y -= 10;
  line('Every figure is counted or measured from your records; nothing is estimated.', 9, regular, MUTED);
  return doc.save();
}
