import { NOT_ABOUT_A_SHIPMENT } from '@marsa/core/inbound';
import { describe, expect, it } from 'vitest';
import { inboxHref, parseInboxQuery } from './list-query';
import {
  inboxTags,
  isUnlinked,
  markValues,
  phoneLine,
  rowTime,
  waitsForYou,
  whatMarsaDid,
  type MessageFacts,
} from './view';

const facts = (over: Partial<MessageFacts> = {}, work: Partial<MessageFacts['work']> = {}): MessageFacts => ({
  channel: 'email',
  status: 'processed',
  classification: 'shipment_update',
  processingError: null,
  crewOff: false,
  ignoredReason: null,
  conversationState: null,
  shipmentRef: null,
  linkMethod: null,
  attachments: 0,
  ...over,
  work: { quote: null, documents: [], invoice: null, repliedAt: null, rates: null, ...work },
});

describe('inboxTags', () => {
  it('reads like the design: link, crew member, state, attachments', () => {
    expect(
      inboxTags(facts({ shipmentRef: 'KCS-10318', classification: 'document_submission', attachments: 1 })),
    ).toEqual([
      { text: 'Linked to KCS-10318', tone: null, link: true },
      { text: 'Documents → Documentation Officer', tone: null },
      { text: '1 attachment', tone: null },
    ]);
    expect(
      inboxTags(
        facts(
          { classification: 'quote_request' },
          { quote: { number: 'Q-1194', status: 'pending_approval' } },
        ),
      ),
    ).toEqual([
      { text: 'Quote request → Pricing Officer', tone: null },
      { text: 'Q-1194 waiting for approval', tone: 'accent' },
    ]);
  });

  it('says why a message waits, and marks an unplaced shipment email', () => {
    expect(inboxTags(facts({ status: 'needs_review' }))[0]).toEqual({
      text: 'Which shipment?',
      tone: 'warn',
    });
    expect(inboxTags(facts({ status: 'needs_review', classification: 'other' }))[0]?.text).toBe(
      'Unsure what it is',
    );
    expect(inboxTags(facts({ status: 'new', processingError: 'AI busy' }))[0]?.text).toBe('Waiting for AI');
    expect(inboxTags(facts({ status: 'new', processingError: 'off', crewOff: true }))[0]?.text).toBe(
      'Coordinator switched off',
    );
    expect(inboxTags(facts({ status: 'failed' }))[0]).toEqual({ text: 'Could not be read', tone: 'crit' });
    expect(inboxTags(facts())).toEqual([{ text: 'Unlinked · pick a shipment', tone: 'warn' }]);
    expect(inboxTags(facts({ status: 'ignored', ignoredReason: NOT_ABOUT_A_SHIPMENT }))).toEqual([
      { text: 'Ignored · not about a shipment', tone: 'muted' },
    ]);
  });

  it('a WhatsApp answered by the crew, or handed over', () => {
    const at = new Date('2026-10-27T05:00:00Z');
    expect(inboxTags(facts({ channel: 'whatsapp', classification: null }, { repliedAt: at }))).toEqual([
      { text: 'Answered by Customer Service Officer', tone: null },
    ]);
    expect(
      inboxTags(
        facts(
          { channel: 'whatsapp', classification: null, conversationState: 'handed_over' },
          { repliedAt: at },
        ),
      ),
    ).toEqual([{ text: 'Handed to a person', tone: 'warn' }]);
  });

  it('an invoice the checks flagged', () => {
    expect(
      inboxTags(
        facts(
          { classification: 'supplier_invoice', shipmentRef: 'KCS-10305' },
          { invoice: { invoiceNumber: 'INV-20931', status: 'flagged' } },
        ),
      ).slice(1),
    ).toEqual([
      { text: 'Supplier invoice → Accounts Payable Officer', tone: null },
      { text: 'INV-20931 needs review', tone: 'warn' },
    ]);
  });
});

describe('phoneLine', () => {
  it('names the one thing that matters, waiting first', () => {
    expect(phoneLine(facts({ status: 'needs_review' }))).toEqual({ text: 'Which shipment?', tone: 'warn' });
    expect(phoneLine(facts({}, { quote: { number: 'Q-1194', status: 'pending_approval' } }))).toEqual({
      text: 'Quote Q-1194 drafted · waiting for you',
      tone: 'accent',
    });
    expect(
      phoneLine(
        facts({ shipmentRef: 'KCS-10305' }, { invoice: { invoiceNumber: 'INV-1', status: 'flagged' } }),
      ),
    ).toEqual({ text: 'Linked to KCS-10305 · INV-1 needs review', tone: 'warn' });
    expect(phoneLine(facts({ shipmentRef: 'KCS-10318' }))).toEqual({
      text: 'Linked to KCS-10318',
      tone: 'ok',
    });
    expect(phoneLine(facts())).toEqual({ text: 'Unlinked · pick a shipment', tone: 'warn' });
    expect(phoneLine(facts({ classification: 'rate_reply' }))).toEqual({ text: 'Rate reply', tone: 'muted' });
    expect(phoneLine(facts({ status: 'ignored', ignoredReason: 'auto_reply' }))).toEqual({
      text: 'Ignored · automatic reply',
      tone: 'muted',
    });
  });
});

describe('waitsForYou and isUnlinked', () => {
  it('waits: review, a quote to approve, a flagged invoice, a handed-over chat', () => {
    expect(waitsForYou(facts({ status: 'needs_review' }))).toBe(true);
    expect(waitsForYou(facts({}, { quote: { number: 'Q-1', status: 'pending_approval' } }))).toBe(true);
    expect(waitsForYou(facts({}, { quote: { number: 'Q-1', status: 'sent' } }))).toBe(false);
    expect(waitsForYou(facts({}, { invoice: { invoiceNumber: null, status: 'flagged' } }))).toBe(true);
    expect(waitsForYou(facts({ channel: 'whatsapp', conversationState: 'handed_over' }))).toBe(true);
    expect(waitsForYou(facts({ status: 'new' }))).toBe(false);
  });

  it('unlinked: an email of a shipment kind without a shipment, never a quote request or chat', () => {
    expect(isUnlinked(facts())).toBe(true);
    expect(isUnlinked(facts({ shipmentRef: 'K-1' }))).toBe(false);
    expect(isUnlinked(facts({ classification: 'quote_request' }))).toBe(false);
    expect(isUnlinked(facts({ channel: 'whatsapp' }))).toBe(false);
    expect(isUnlinked(facts({ status: 'needs_review', classification: null }))).toBe(true);
    expect(isUnlinked(facts({ status: 'ignored' }))).toBe(false);
  });
});

describe('whatMarsaDid', () => {
  it('lists the link, the documents read and the work handed on', () => {
    expect(
      whatMarsaDid(
        facts(
          { shipmentRef: 'KCS-10318', linkMethod: 'reference_match' },
          {
            documents: [
              { docType: 'arrival_notice', title: 'Arrival notice' },
              { docType: 'bill_of_lading', title: 'B/L' },
            ],
          },
        ),
      ),
    ).toEqual([
      'Matched a reference in the email to KCS-10318',
      'Read the arrival notice and filed it on KCS-10318',
      'Read the B/L and filed it on KCS-10318',
    ]);
    expect(
      whatMarsaDid(
        facts(
          { classification: 'quote_request' },
          { quote: { number: 'Q-1194', status: 'pending_approval' } },
        ),
      ),
    ).toEqual(['Passed it to the Pricing Officer: quote Q-1194 waiting for approval']);
  });

  it("a supplier's rates go to the Procurement Officer, on their request and its quote", () => {
    const rates = (over: Partial<NonNullable<MessageFacts['work']['rates']>>) =>
      whatMarsaDid(
        facts(
          { classification: 'rate_reply' },
          { rates: { requestRef: 'RR-1042', quoteNumber: 'Q-1190', late: false, ...over } },
        ),
      );
    expect(rates({})).toEqual(['Passed the rates to the Procurement Officer: added to RR-1042 for Q-1190']);
    expect(rates({ late: true })).toEqual([
      'Passed the rates to the Procurement Officer: added to RR-1042 for Q-1190, compared with the price already quoted',
    ]);
    expect(rates({ quoteNumber: null })).toEqual([
      'Passed the rates to the Procurement Officer: added to RR-1042',
    ]);
  });

  it('a waiting or ignored message says so; a fresh one has nothing yet', () => {
    expect(whatMarsaDid(facts({ status: 'needs_review' }))).toEqual([
      'Could not tell which shipment it is about: it waits for a person',
    ]);
    expect(whatMarsaDid(facts({ status: 'ignored', ignoredReason: NOT_ABOUT_A_SHIPMENT }))).toEqual([
      'A person marked it as not about a shipment',
    ]);
    expect(whatMarsaDid(facts({ status: 'ignored', ignoredReason: 'newsletter' }))).toEqual([
      'Set it aside: newsletter',
    ]);
    expect(whatMarsaDid(facts({ status: 'new' }))).toEqual([]);
  });
});

describe('markValues', () => {
  it('marks every value found, case-insensitive, longest first', () => {
    expect(
      markValues('Container MSCU6612083 arrives at Jebel Ali.', ['mscu6612083', 'Jebel Ali', 'Jebel']),
    ).toEqual([
      { text: 'Container ', mark: false },
      { text: 'MSCU6612083', mark: true },
      { text: ' arrives at ', mark: false },
      { text: 'Jebel Ali', mark: true },
      { text: '.', mark: false },
    ]);
  });

  it('skips short values and handles no match or no text', () => {
    expect(markValues('A 20 GP box', ['20', 'GP'])).toEqual([{ text: 'A 20 GP box', mark: false }]);
    expect(markValues('Nothing here', ['MSCU1'])).toEqual([{ text: 'Nothing here', mark: false }]);
    expect(markValues('', ['MSCU1'])).toEqual([]);
  });
});

describe('rowTime', () => {
  const now = new Date('2026-10-27T05:46:00Z');
  it('the clock today, the date before, in the tenant zone', () => {
    expect(rowTime(new Date('2026-10-27T04:12:00Z'), now, 'Asia/Dubai')).toBe('08:12');
    expect(rowTime(new Date('2026-10-26T19:59:00Z'), now, 'Asia/Dubai')).toBe('26 Oct');
    expect(rowTime(null, now, 'Asia/Dubai')).toBe('');
  });
});

describe('inbox query', () => {
  it('parses and builds the URL, keeping the view while a message is open', () => {
    const q = parseInboxQuery({ view: 'review', page: '2' });
    expect(q).toEqual({ view: 'review', page: 2 });
    expect(parseInboxQuery({ view: 'nope', page: '-1' })).toEqual({ view: 'all', page: 1 });
    expect(inboxHref(q, { id: 'm1' })).toBe('/app/inbox/m1?view=review&page=2');
    expect(inboxHref(q, { view: 'all' })).toBe('/app/inbox');
    expect(inboxHref(q, { page: 3 })).toBe('/app/inbox?view=review&page=3');
  });
});
