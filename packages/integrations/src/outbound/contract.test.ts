import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GraphEmailAdapter, MARSA_KEY_PROPERTY } from './graph';
import { WhatsAppCloudAdapter } from './whatsapp-cloud';
import type { OutboundEmail } from './types';

// Contract tests (10-testing §1): the requests the live adapters make, and how provider errors map.

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const email: OutboundEmail = {
  fromAddress: 'quotes@kanzaracargo.ae',
  to: [{ email: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' }],
  cc: [],
  subject: 'Your quote Q-1194',
  body: 'Dear Hassan, …',
  replyToExternalId: null,
  attachments: [
    { filename: 'Q-1194.pdf', contentType: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) },
  ],
};

const graph = () =>
  new GraphEmailAdapter({
    mailbox: 'quotes@kanzaracargo.ae',
    getAccessToken: async () => 'tok',
    traceId: '01JBX4T7QK2Z9P8M7N6V5C4D3E',
  });

describe('Microsoft Graph email', () => {
  it('sends with the bearer token, trace id, recipients and attachments', async () => {
    let seen: {
      url: string;
      auth: string | null;
      trace: string | null;
      body: Record<string, unknown>;
    } | null = null;
    server.use(
      http.post('https://graph.microsoft.com/v1.0/users/:user/sendMail', async ({ request }) => {
        seen = {
          url: request.url,
          auth: request.headers.get('authorization'),
          trace: request.headers.get('client-request-id'),
          body: (await request.json()) as Record<string, unknown>,
        };
        return new HttpResponse(null, { status: 202 });
      }),
    );
    const r = await graph().send(email, 'appr-1:0');
    expect(r).toEqual({ ok: true, value: { externalId: 'graph:appr-1:0', messageId: null } });
    expect(seen!.url).toContain('/users/quotes%40kanzaracargo.ae/sendMail');
    expect(seen!.auth).toBe('Bearer tok');
    expect(seen!.trace).toBe('01JBX4T7QK2Z9P8M7N6V5C4D3E');
    const message = seen!.body.message as Record<string, unknown>;
    expect(message.toRecipients).toEqual([
      { emailAddress: { address: 'hassan@almajidtrading.ae', name: 'Hassan Al Majid' } },
    ]);
    expect((message.attachments as Array<{ contentBytes: string }>)[0]!.contentBytes).toBe('JVBERg==');
    // Our key travels with the message, so a retry can find it in Sent Items (02 §4.5).
    expect(message.internetMessageHeaders).toEqual([{ name: 'x-marsa-approval-id', value: 'appr-1:0' }]);
    expect(message.singleValueExtendedProperties).toEqual([{ id: MARSA_KEY_PROPERTY, value: 'appr-1:0' }]);
  });

  it('sends from the mailbox the draft names', async () => {
    let url = '';
    server.use(
      http.post('https://graph.microsoft.com/v1.0/users/:user/sendMail', ({ request }) => {
        url = request.url;
        return new HttpResponse(null, { status: 202 });
      }),
    );
    await graph().send({ ...email, fromAddress: 'ops@kanzaracargo.ae' }, 'k');
    expect(url).toContain('/users/ops%40kanzaracargo.ae/sendMail');
  });

  it('on a retry, a message already in Sent Items is not sent again', async () => {
    let sends = 0;
    let filter = '';
    server.use(
      http.get(
        'https://graph.microsoft.com/v1.0/users/:user/mailFolders/SentItems/messages',
        ({ request }) => {
          filter = new URL(request.url).searchParams.get('$filter') ?? '';
          return HttpResponse.json({ value: [{ id: 'AAMkSent=' }] });
        },
      ),
      http.post('https://graph.microsoft.com/v1.0/users/:user/sendMail', () => {
        sends++;
        return new HttpResponse(null, { status: 202 });
      }),
    );
    expect(await graph().send(email, 'appr-3:0', { checkSent: true })).toEqual({
      ok: true,
      value: { externalId: 'AAMkSent=', messageId: null },
    });
    expect(sends).toBe(0);
    expect(filter).toContain("ep/value eq 'appr-3:0'");
  });

  it('sends on a retry when Sent Items has nothing, and waits when the lookup fails', async () => {
    let sends = 0;
    server.use(
      http.get('https://graph.microsoft.com/v1.0/users/:user/mailFolders/SentItems/messages', () =>
        HttpResponse.json({ value: [] }),
      ),
      http.post('https://graph.microsoft.com/v1.0/users/:user/sendMail', () => {
        sends++;
        return new HttpResponse(null, { status: 202 });
      }),
    );
    expect(await graph().send(email, 'k', { checkSent: true })).toMatchObject({ ok: true });
    expect(sends).toBe(1);
    server.use(
      http.get('https://graph.microsoft.com/v1.0/users/:user/mailFolders/SentItems/messages', () =>
        HttpResponse.text('busy', { status: 503 }),
      ),
    );
    expect(await graph().send(email, 'k', { checkSent: true })).toMatchObject({
      ok: false,
      error: { retryable: true },
    });
    expect(sends).toBe(1);
  });

  it('replies in the thread when the draft answers a message', async () => {
    let url = '';
    server.use(
      http.post('https://graph.microsoft.com/v1.0/users/:user/messages/:id/reply', ({ request }) => {
        url = request.url;
        return new HttpResponse(null, { status: 202 });
      }),
    );
    await graph().send({ ...email, replyToExternalId: 'AAMk=' }, 'appr-2:0');
    expect(url).toContain('/messages/AAMk%3D/reply');
  });

  it.each([
    [401, 'not_configured', false],
    [429, 'unavailable', true],
    [503, 'unavailable', true],
    [400, 'rejected', false],
  ] as const)('maps HTTP %d to %s', async (status, kind, retryable) => {
    server.use(
      http.post('https://graph.microsoft.com/v1.0/users/:user/sendMail', () =>
        HttpResponse.text('nope', { status }),
      ),
    );
    const r = await graph().send(email, 'k');
    expect(r).toMatchObject({ ok: false, error: { kind, retryable } });
  });

  it('a token failure is a configuration problem, not a retry', async () => {
    const adapter = new GraphEmailAdapter({
      mailbox: 'm',
      getAccessToken: async () => Promise.reject(new Error('refresh token revoked')),
      traceId: 't',
    });
    expect(await adapter.send(email, 'k')).toMatchObject({
      ok: false,
      error: { kind: 'not_configured', retryable: false },
    });
  });
});

describe('WhatsApp Cloud API', () => {
  const wa = () => new WhatsAppCloudAdapter({ phoneNumberId: '1234567890', accessToken: 'wa-tok' });

  it('sends a text and returns the message id', async () => {
    let body: unknown;
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', async ({ request }) => {
        body = await request.json();
        expect(request.headers.get('authorization')).toBe('Bearer wa-tok');
        return HttpResponse.json({ messages: [{ id: 'wamid.ABC' }] });
      }),
    );
    expect(await wa().sendText('+971501234567', 'Your shipment arrived', 'k')).toEqual({
      ok: true,
      value: { externalId: 'wamid.ABC', messageId: null },
    });
    expect(body).toEqual({
      messaging_product: 'whatsapp',
      to: '971501234567',
      type: 'text',
      text: { body: 'Your shipment arrived' },
    });
  });

  it('an unclear outcome is final, never resent', async () => {
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', () =>
        HttpResponse.json({ messages: [] }),
      ),
    );
    expect(await wa().sendText('+971501234567', 'x', 'k')).toMatchObject({
      ok: false,
      error: { retryable: false, message: expect.stringContaining('check the chat') },
    });
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', () => HttpResponse.text('<html>')),
    );
    expect(await wa().sendText('+971501234567', 'x', 'k')).toMatchObject({
      ok: false,
      error: { retryable: false },
    });
    server.use(http.post('https://graph.facebook.com/v21.0/1234567890/messages', () => HttpResponse.error()));
    expect(await wa().sendText('+971501234567', 'x', 'k')).toMatchObject({
      ok: false,
      error: { retryable: false },
    });
  });

  it('sends a document: the file is uploaded first, then sent with its caption', async () => {
    let upload: FormData | null = null;
    let body: unknown;
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/media', async ({ request }) => {
        upload = await request.formData();
        return HttpResponse.json({ id: 'media-1' });
      }),
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ messages: [{ id: 'wamid.DOC' }] });
      }),
    );
    const doc = { filename: 'invoice.pdf', contentType: 'application/pdf', bytes: new Uint8Array([37, 80]) };
    expect(await wa().sendDocument('+971501234567', doc, 'Your invoice', 'k')).toEqual({
      ok: true,
      value: { externalId: 'wamid.DOC', messageId: null },
    });
    expect(upload!.get('messaging_product')).toBe('whatsapp');
    expect((upload!.get('file') as File).name).toBe('invoice.pdf');
    expect(body).toEqual({
      messaging_product: 'whatsapp',
      to: '971501234567',
      type: 'document',
      document: { id: 'media-1', filename: 'invoice.pdf', caption: 'Your invoice' },
    });
  });

  it('a failed upload sends nothing and may be retried', async () => {
    let sent = false;
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/media', () =>
        HttpResponse.json({}, { status: 503 }),
      ),
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', () => {
        sent = true;
        return HttpResponse.json({ messages: [{ id: 'x' }] });
      }),
    );
    const doc = { filename: 'bl.pdf', contentType: 'application/pdf', bytes: new Uint8Array([1]) };
    expect(await wa().sendDocument('+971501234567', doc, null, 'k')).toMatchObject({
      ok: false,
      error: { retryable: true },
    });
    expect(sent).toBe(false);
  });

  it('reports a message outside the 24-hour window as rejected', async () => {
    server.use(
      http.post('https://graph.facebook.com/v21.0/1234567890/messages', () =>
        HttpResponse.json({ error: { code: 131047, message: 'Re-engagement message' } }, { status: 400 }),
      ),
    );
    expect(await wa().sendText('+971501234567', 'x', 'k')).toMatchObject({
      ok: false,
      error: { kind: 'rejected', retryable: false },
    });
  });
});
