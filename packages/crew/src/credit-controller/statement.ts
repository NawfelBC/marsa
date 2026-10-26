import { createHash } from 'node:crypto';
import type { OverdueInvoice } from '@marsa/core/collections';
import { statementTotals } from '@marsa/core/collections';
import { formatMoney } from '@marsa/core/format';
import { filesRepo, type TenantDb } from '@marsa/db';
import type { FileStorage } from '@marsa/integrations';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

// The statement of account a reminder carries (02 §3.11 step 3): the tenant's letterhead, the customer,
// every open invoice with its due date, days overdue and balance, and the total per currency. Every
// figure is code's. Standard PDF fonts cover Latin text only: an Arabic statement needs an embedded
// font (deferred with the Arabic report PDF, B61), so names are written in their Latin form.

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const INK = rgb(0.09, 0.09, 0.1);
const MUTED = rgb(0.42, 0.43, 0.46);
const ACCENT = rgb(0.95, 0.42, 0.23);

/** Only characters the standard fonts can encode. */
function pdfText(text: string): string {
  return text
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

export interface StatementInput {
  company: { name: string; legalName: string | null };
  customer: string;
  /** "27 October 2026". */
  dateText: string;
  invoices: Array<OverdueInvoice & { issueDate: string }>;
}

export async function statementPdf(input: StatementInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`Statement of account - ${input.customer}`));
  // A fixed date keeps the bytes (and the file's hash) the same for the same statement.
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M;
  const draw = (s: string, x: number, size: number, font: PDFFont = regular, color = INK) =>
    page.drawText(pdfText(s), { x, y: y - size, size, font, color });
  const right = (s: string, xRight: number, size: number, font: PDFFont = regular, color = INK) =>
    draw(s, xRight - font.widthOfTextAtSize(pdfText(s), size), size, font, color);

  draw(input.company.legalName ?? input.company.name, M, 16, bold);
  y -= 24;
  draw('Statement of account', M, 11, regular, MUTED);
  right(input.dateText, A4.w - M, 11, regular, MUTED);
  y -= 30;
  draw(`To: ${input.customer}`, M, 11, bold);
  y -= 28;

  const cols = { number: M, issued: M + 130, due: M + 230, days: M + 380, balance: A4.w - M };
  const header = () => {
    draw('Invoice', cols.number, 9, bold, MUTED);
    draw('Issued', cols.issued, 9, bold, MUTED);
    draw('Due', cols.due, 9, bold, MUTED);
    right('Days overdue', cols.days + 40, 9, bold, MUTED);
    right('Balance', cols.balance, 9, bold, MUTED);
    y -= 18;
  };
  header();
  for (const i of input.invoices) {
    if (y < M + 60) {
      page = doc.addPage([A4.w, A4.h]);
      y = A4.h - M;
      header();
    }
    draw(i.number, cols.number, 10);
    draw(i.issueDate, cols.issued, 10);
    draw(i.dueDate, cols.due, 10);
    right(i.daysOverdue > 0 ? String(i.daysOverdue) : '-', cols.days + 40, 10);
    right(formatMoney(i.balanceMinor, i.currency, { decimals: 'always' }), cols.balance, 10);
    y -= 16;
  }
  y -= 8;
  page.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.5, color: MUTED });
  y -= 10;
  for (const t of statementTotals(input.invoices)) {
    draw(`Total overdue (${t.currency})`, M, 11, bold);
    right(formatMoney(t.balanceMinor, t.currency, { decimals: 'always' }), cols.balance, 11, bold, ACCENT);
    y -= 18;
  }
  return doc.save();
}

/** The statement stored as a generated file, ready to attach to the reminder. */
export async function storeStatement(
  scope: TenantDb,
  storage: FileStorage,
  input: StatementInput & { customerId: string; dateKey: string },
): Promise<{ fileId: string; filename: string }> {
  const bytes = await statementPdf(input);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const filename = `Statement ${pdfText(input.customer).replace(/[^A-Za-z0-9 .-]/g, '')} ${input.dateKey}.pdf`;
  const storageKey = `generated/${scope.tenantId}/statements/${input.customerId}-${input.dateKey}-${sha256.slice(0, 12)}.pdf`;
  const existing = await storage.get(storageKey);
  if (!existing) await storage.put(storageKey, bytes, 'application/pdf');
  const fileId = await filesRepo.createGenerated(scope, {
    storageKey: `${storageKey}`,
    filename,
    mimeType: 'application/pdf',
    sizeBytes: bytes.byteLength,
    sha256,
  });
  return { fileId, filename };
}
