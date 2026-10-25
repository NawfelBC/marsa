import { describe, expect, it } from 'vitest';
import {
  expiresAtFor,
  outboundMessages,
  parsePayload,
  payloadDiff,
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
