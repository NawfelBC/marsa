// A one-page "sample" PDF for demo documents that have no real file behind them (09 §1.6: a shared
// placeholder per type with a clear sample watermark). Plain PDF 1.4, standard Helvetica, ASCII only.

const escape = (text: string) => text.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');

export function samplePdf(title: string, subtitle: string): Uint8Array {
  const content = [
    'BT /F1 54 Tf 0.85 0.85 0.85 rg 1 0 0 1 120 420 Tm 0.7071 0.7071 -0.7071 0.7071 140 300 Tm (SAMPLE) Tj ET',
    `BT /F1 20 Tf 0.1 0.1 0.1 rg 1 0 0 1 60 760 Tm (${escape(title)}) Tj ET`,
    `BT /F1 11 Tf 0.35 0.35 0.35 rg 1 0 0 1 60 738 Tm (${escape(subtitle)}) Tj ET`,
    'BT /F1 11 Tf 0.35 0.35 0.35 rg 1 0 0 1 60 716 Tm (Demo data: this document stands in for the original file.) Tj ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
