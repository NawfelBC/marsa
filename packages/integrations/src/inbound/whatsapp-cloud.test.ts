import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeWhatsAppMediaClient, parseWhatsAppWebhook, verifyWhatsAppSignature } from './whatsapp-cloud';

const secret = 'app-secret';
const sign = (body: string, key = secret) => `sha256=${createHmac('sha256', key).update(body).digest('hex')}`;

const envelope = (messages: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'waba',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '971 4 000 0001', phone_number_id: 'pn-1' },
            contacts: [{ wa_id: '971502220301', profile: { name: 'Daniel Costa' } }],
            messages,
          },
        },
      ],
    },
  ],
});

describe('WhatsApp Cloud webhooks (02 §3.1)', () => {
  it('accepts only the app secret’s signature over the exact body', () => {
    const body = JSON.stringify(envelope([]));
    expect(verifyWhatsAppSignature(body, sign(body), secret)).toBe(true);
    expect(verifyWhatsAppSignature(`${body} `, sign(body), secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, sign(body, 'other'), secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, null, secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, 'sha256=zz', secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, sign(body), '')).toBe(false);
  });

  it('reads text and media messages with the sender’s name, and skips what it cannot read', () => {
    const events = parseWhatsAppWebhook(
      envelope([
        {
          id: 'wamid.1',
          from: '971502220301',
          timestamp: '1793080000',
          type: 'text',
          text: { body: 'Where is my container?' },
        },
        {
          id: 'wamid.2',
          from: '971502220301',
          timestamp: '1793080060',
          type: 'document',
          document: { id: 'media-9', mime_type: 'application/pdf', filename: 'BL.pdf', caption: 'the B/L' },
        },
        { id: 'broken' },
      ]),
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      phoneNumberId: 'pn-1',
      to: '+97140000001',
      messageId: 'wamid.1',
      from: '+971502220301',
      fromName: 'Daniel Costa',
      text: 'Where is my container?',
      media: null,
    });
    expect(events[1]).toMatchObject({
      text: 'the B/L',
      media: { id: 'media-9', mimeType: 'application/pdf', filename: 'BL.pdf', kind: 'document' },
    });
    expect(parseWhatsAppWebhook({ object: 'page' })).toEqual([]);
    expect(parseWhatsAppWebhook(null)).toEqual([]);
  });

  it('the fake media client serves known ids only', async () => {
    const client = new FakeWhatsAppMediaClient({
      m1: { bytes: new Uint8Array([1]), mimeType: 'image/jpeg' },
    });
    expect((await client.download('m1')).ok).toBe(true);
    expect((await client.download('m2')).ok).toBe(false);
  });
});
