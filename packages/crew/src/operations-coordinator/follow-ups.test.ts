import { describe, expect, it } from 'vitest';
import { followUps } from './process-message';

// Step 8's follow-up work (02 §3.1): every file is identified before anyone reads it as something.
describe('followUps', () => {
  const files = [
    { id: 'f1', filename: 'INV-20931.pdf', mimeType: 'application/pdf', sizeBytes: 40_000 },
    { id: 'f2', filename: 'POD.pdf', mimeType: 'application/pdf', sizeBytes: 30_000 },
    { id: 'f3', filename: 'logo.png', mimeType: 'image/png', sizeBytes: 2_000 },
  ];
  it('a supplier invoice email has its files identified (the invoice and a POD sent with it)', () => {
    expect(followUps('m1', 'supplier_invoice', files)).toEqual([
      { job: 'document.extract', payload: { messageId: 'm1', fileId: 'f1' } },
      { job: 'document.extract', payload: { messageId: 'm1', fileId: 'f2' } },
    ]);
  });
  it('a quote request also goes to pricing', () => {
    expect(followUps('m1', 'quote_request', []).map((d) => d.job)).toEqual(['quote.price']);
    // A customer answering a sent quote ("please go ahead") is never priced as a new request.
    expect(followUps('m1', 'quote_request', [], true).map((d) => d.job)).toEqual(['quotes.reply_received']);
    expect(followUps('m1', 'customer_query', [], true).map((d) => d.job)).toEqual(['quotes.reply_received']);
  });
  it('a supplier’s reply to our rate request: its rate sheet is read with the reply, not identified', () => {
    expect(followUps('m1', 'rate_reply', files)).toEqual([
      { job: 'rates.parse_reply', payload: { messageId: 'm1' } },
    ]);
  });

  it('an unsolicited rate sheet the model calls a rate reply still has its files read (B282)', () => {
    expect(followUps('m1', 'rate_reply', files, false, false).map((d) => d.job)).toEqual([
      'document.extract',
      'document.extract',
      'rates.parse_reply',
    ]);
  });
});
