import { describe, expect, it } from 'vitest';
import {
  expiresAtFor,
  mergeEdit,
  outboundMessages,
  parsePayload,
  payloadDiff,
  agedPriority,
  priorityFor,
  PAYLOAD_SCHEMAS,
} from './approval-kinds';
import { APPROVAL_KINDS } from './enums';
import { DEFAULT_RULES } from './rules';

const ID = '0b6f2a1e-4c3d-4e5f-9a8b-7c6d5e4f3a2b';
const email = {
  channel: 'email',
  to: [{ email: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' }],
  subject: 'Your quote Q-1194',
  body: 'Dear Hassan, please find our offer.',
};

describe('approval payloads (05, 02 §2.5.3)', () => {
  it('has a schema for every kind', () => {
    expect(Object.keys(PAYLOAD_SCHEMAS).sort()).toEqual([...APPROVAL_KINDS].sort());
  });

  it('fills defaults on a valid send_quote draft', () => {
    const r = parsePayload('send_quote', { quoteId: ID, message: email });
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.payload.message).toMatchObject({
        cc: [],
        attachments: [],
        language: 'en',
        fromMailboxId: null,
      });
  });

  it.each([
    [
      'an empty body',
      { quoteId: ID, message: { ...email, body: '   ' } },
      'message.body',
      'The message is empty',
    ],
    ['no recipient', { quoteId: ID, message: { ...email, to: [] } }, 'message.to', 'Add a recipient'],
    [
      'a bad address',
      { quoteId: ID, message: { ...email, to: [{ email: 'not-an-email' }] } },
      'message.to.0.email',
      undefined,
    ],
    ['an unknown field', { quoteId: ID, message: email, price: 5000 }, '', undefined],
  ])('refuses %s', (_name, payload, path, message) => {
    const r = parsePayload('send_quote', payload);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.some((e) => e.path === path)).toBe(true);
      if (message) expect(r.errors.find((e) => e.path === path)?.message).toBe(message);
    }
  });

  it('validates WhatsApp numbers in international format', () => {
    expect(
      parsePayload('send_whatsapp', { message: { channel: 'whatsapp', to: '+971501234567', body: 'Hi' } }).ok,
    ).toBe(true);
    expect(
      parsePayload('send_whatsapp', { message: { channel: 'whatsapp', to: '0501234567', body: 'Hi' } }).ok,
    ).toBe(false);
  });

  it('lists the messages an approval sends', () => {
    expect(outboundMessages('send_quote', { quoteId: ID, message: email })).toHaveLength(1);
    expect(
      outboundMessages('send_rate_requests', {
        rateRequestId: ID,
        requests: [
          { partnerOrganizationId: ID, message: email },
          { partnerOrganizationId: ID, message: { ...email, to: [{ email: 'b@partner.com' }] } },
        ],
      }),
    ).toHaveLength(2);
    expect(outboundMessages('post_supplier_invoice', { invoiceIds: [ID] })).toEqual([]);
    expect(outboundMessages('link_message', { messageId: ID, candidateShipmentIds: [] })).toEqual([]);
    expect(outboundMessages('send_quote', { broken: true })).toEqual([]);
  });
});

describe('priorityFor (02 §2.5.1)', () => {
  it.each([
    ['send_chase', { blockingDocumentWithin48h: true }, 'urgent'],
    ['send_quote', { quoteRequestAgeBusinessMinutes: 121 }, 'urgent'],
    ['send_quote', { quoteRequestAgeBusinessMinutes: 30 }, 'high'],
    ['resolve_mismatch', {}, 'high'],
    ['post_supplier_invoice', { mismatchOrVatIssue: true }, 'high'],
    ['send_followup', {}, 'normal'],
    ['send_email', { checkIn: true }, 'low'],
  ] as const)('%s %j → %s', (kind, ctx, priority) => expect(priorityFor(kind, ctx)).toBe(priority));
});

describe('agedPriority (02 §2.5.1, B90)', () => {
  it.each([
    ['send_quote', 'high', { quoteRequestAgeBusinessMinutes: 121 }, 'urgent'],
    ['send_quote', 'high', { quoteRequestAgeBusinessMinutes: 120 }, 'high'],
    ['send_chase', 'normal', { blockingDocumentWithin48h: true }, 'urgent'],
    ['send_chase', 'normal', { blockingDocumentWithin48h: false }, 'normal'],
    // Never lowered: an urgent chase stays urgent after the shipment's date moves out.
    ['send_chase', 'urgent', { blockingDocumentWithin48h: false }, 'urgent'],
    ['send_email', 'high', { checkIn: true }, 'high'],
  ] as const)('%s %s %j → %s', (kind, current, ctx, priority) =>
    expect(agedPriority(kind, current, ctx)).toBe(priority),
  );
});

describe('expiresAtFor', () => {
  const at = new Date('2026-10-27T05:46:00Z');
  it('uses the kind expiry hours', () => {
    expect(expiresAtFor('send_quote', at, DEFAULT_RULES).getTime() - at.getTime()).toBe(72 * 3_600_000);
    expect(expiresAtFor('send_chase', at, DEFAULT_RULES).getTime() - at.getTime()).toBe(48 * 3_600_000);
    expect(expiresAtFor('link_message', at, DEFAULT_RULES).getTime() - at.getTime()).toBe(168 * 3_600_000);
  });
});

describe('payloadDiff', () => {
  it('lists changed leaves only', () => {
    expect(
      payloadDiff(
        { message: { subject: 'A', body: 'Hello', to: [{ email: 'x@y.ae' }] } },
        { message: { subject: 'A', body: 'Hello there', to: [{ email: 'x@y.ae' }] } },
      ),
    ).toEqual([{ path: 'message.body', before: 'Hello', after: 'Hello there' }]);
    expect(payloadDiff({ a: 1 }, { a: 1 })).toEqual([]);
    expect(payloadDiff({ a: [1] }, { a: [1, 2] })).toEqual([{ path: 'a.1', before: undefined, after: 2 }]);
  });
});

describe('mergeEdit (02 §2.5.3: what an edit may change)', () => {
  const ID2 = '1c7e3b2f-5d4e-4f6a-8b9c-8d7e6f5a4b3c';
  const ID3 = '2d8f4c3a-6e5f-4a7b-9c0d-9e8f7a6b5c4d';
  const quote = {
    quoteId: ID,
    belowMarginFloor: true,
    message: { ...email, fromMailboxId: ID2, attachments: [{ fileId: ID3, filename: 'Q-1194.pdf' }] },
  };

  it('takes the message text and recipients from the edit', () => {
    const r = mergeEdit('send_quote', quote, {
      ...quote,
      message: { ...quote.message, body: 'Dear Hassan, revised.', cc: [{ email: 'ops@kcs.ae' }] },
    });
    expect(r.ok && r.payload.message).toMatchObject({
      body: 'Dear Hassan, revised.',
      cc: [{ email: 'ops@kcs.ae' }],
    });
  });

  it('the text may not carry a price the quote does not: prices change on the quote (02 §3.6 edge case 14)', () => {
    const priced = {
      ...quote,
      message: { ...quote.message, body: 'Option A: AED 6,692. Option B: AED 5,816.' },
    };
    const cut = mergeEdit('send_quote', priced, {
      ...priced,
      message: { ...priced.message, body: 'Option B: AED 5,816 all in.' },
    });
    expect(cut.ok).toBe(true);
    for (const body of ['Option B: AED 4,900 all in.', 'Option B: 4,900 AED.', 'Option B: AED 5,816.50']) {
      const changed = mergeEdit('send_quote', priced, { ...priced, message: { ...priced.message, body } });
      expect(changed).toMatchObject({
        ok: false,
        errors: [{ path: 'message.body', message: expect.stringMatching(/not on the quote/) }],
      });
    }
  });

  it('keeps ids, flags, the mailbox and attachments as drafted', () => {
    const r = mergeEdit('send_quote', quote, {
      quoteId: ID2,
      belowMarginFloor: false,
      message: { ...quote.message, fromMailboxId: null, attachments: [] },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.quoteId).toBe(ID);
    expect(r.payload.belowMarginFloor).toBe(true);
    expect(r.payload.message).toMatchObject({ fromMailboxId: ID2, attachments: [] });
  });

  it('refuses a new attachment or a channel change', () => {
    const added = mergeEdit('send_quote', quote, {
      ...quote,
      message: { ...quote.message, attachments: [{ fileId: ID2, filename: 'other.pdf' }] },
    });
    expect(added.ok).toBe(false);
    const channel = mergeEdit('send_quote', quote, {
      ...quote,
      message: { channel: 'whatsapp', to: '+971501234567', body: 'hi' },
    });
    expect(channel.ok).toBe(false);
  });

  it('a WhatsApp document copy can be removed by the approver, never swapped for another file', () => {
    const stored = {
      message: {
        channel: 'whatsapp',
        to: '+971501234567',
        body: 'Here is the invoice for KCS-10301.',
        attachments: [{ fileId: ID, filename: 'invoice.pdf' }],
      },
    };
    const removed = mergeEdit('send_whatsapp', stored, {
      message: { ...stored.message, body: 'Here it is.', attachments: [] },
    });
    expect(removed.ok && removed.payload.message).toMatchObject({ body: 'Here it is.', attachments: [] });
    const swapped = mergeEdit('send_whatsapp', stored, {
      message: { ...stored.message, attachments: [{ fileId: ID2, filename: 'other.pdf' }] },
    });
    expect(swapped.ok).toBe(false);
    // The documents go only to the number that asked.
    expect(
      mergeEdit('send_whatsapp', stored, { message: { ...stored.message, to: '+971509999999' } }).ok,
    ).toBe(false);
    // A body-only edit keeps the copies.
    const kept = mergeEdit('send_whatsapp', stored, { message: { ...stored.message, body: 'Hi' } });
    expect(kept.ok && kept.payload.message.attachments).toEqual([{ fileId: ID, filename: 'invoice.pdf' }]);
  });

  it('only removes invoices from a batch', () => {
    const stored = { invoiceIds: [ID, ID2] };
    const removed = mergeEdit('post_supplier_invoice', stored, { invoiceIds: [ID2] });
    expect(removed.ok && removed.payload.invoiceIds).toEqual([ID2]);
    expect(mergeEdit('post_supplier_invoice', stored, { invoiceIds: [ID, ID3] }).ok).toBe(false);
    expect(mergeEdit('post_supplier_invoice', stored, { invoiceIds: [] }).ok).toBe(false);
  });

  it('removes rate-request partners and edits their messages', () => {
    const stored = {
      rateRequestId: ID,
      requests: [
        { partnerOrganizationId: ID2, message: email },
        { partnerOrganizationId: ID3, message: email },
      ],
    };
    const r = mergeEdit('send_rate_requests', stored, {
      rateRequestId: ID3,
      requests: [{ partnerOrganizationId: ID3, message: { ...email, body: 'Rates please' } }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.rateRequestId).toBe(ID);
    expect(r.payload.requests).toHaveLength(1);
    expect(r.payload.requests[0]!.message.body).toBe('Rates please');
    expect(
      mergeEdit('send_rate_requests', stored, {
        rateRequestId: ID,
        requests: [{ partnerOrganizationId: ID, message: email }],
      }).ok,
    ).toBe(false);
  });

  it('chooses the linked shipment among the candidates only', () => {
    const stored = { messageId: ID, candidateShipmentIds: [ID2, ID3] };
    const r = mergeEdit('link_message', stored, { ...stored, chosenShipmentId: ID3 });
    expect(r.ok && r.payload.chosenShipmentId).toBe(ID3);
    expect(mergeEdit('link_message', stored, { ...stored, chosenShipmentId: ID }).ok).toBe(false);
  });
});
