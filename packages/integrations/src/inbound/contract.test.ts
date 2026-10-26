import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GmailMailboxReader, googleAccessToken } from './gmail';
import { createSubscription, GraphMailboxReader, renewSubscription } from './graph';
import {
  adminConsentUrl,
  GraphTokenProvider,
  graphClientState,
  redeemSignIn,
  signInUrl,
  verifiedDomains,
  verifyGraphClientState,
} from './graph-auth';

const DIR = '7f0c6c7e-0000-4000-8000-000000000001';

// Contract tests (10-testing §1): the requests the mail readers make and how provider answers map.

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const G = 'https://graph.microsoft.com/v1.0';
const reader = () =>
  new GraphMailboxReader({ mailbox: 'quotes@kcs.ae', getAccessToken: async () => 'tok', traceId: 'trace-1' });

const message = (id: string) => ({
  id,
  internetMessageId: `<${id}@bluewave.in>`,
  conversationId: 'conv-1',
  subject: 'KCS-10318 documents',
  receivedDateTime: '2026-10-27T05:30:00Z',
  from: { emailAddress: { address: 'Sana@Bluewave-Logistics.in', name: 'Sana Iyer' } },
  toRecipients: [{ emailAddress: { address: 'quotes@kcs.ae' } }],
  ccRecipients: [],
  body: { contentType: 'html', content: '<p>Please find attached.</p>' },
  internetMessageHeaders: [
    { name: 'In-Reply-To', value: '<root@kcs.ae>' },
    { name: 'X-MS-Exchange-Organization-AuthAs', value: 'Anonymous' },
  ],
  attachments: [
    {
      '@odata.type': '#microsoft.graph.fileAttachment',
      id: 'att-1',
      name: 'invoice.pdf',
      contentType: 'application/pdf',
      size: 1200,
      isInline: false,
    },
    {
      '@odata.type': '#microsoft.graph.itemAttachment',
      id: 'att-2',
      name: 'Fwd booking',
      size: 3000,
      isInline: false,
    },
    { '@odata.type': '#microsoft.graph.referenceAttachment', id: 'att-3', name: 'OneDrive link', size: 0 },
  ],
});

describe('Microsoft Graph inbox', () => {
  it('reads the delta pages, then each new message with headers and attachments', async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${G}/users/:user/mailFolders/inbox/messages/delta`, ({ request }) => {
        seen.push(request.url);
        expect(request.headers.get('authorization')).toBe('Bearer tok');
        expect(request.headers.get('prefer')).toContain('odata.maxpagesize=50');
        const page = new URL(request.url).searchParams.get('page');
        return page
          ? HttpResponse.json({
              value: [{ id: 'm2' }, { id: 'gone', '@removed': { reason: 'deleted' } }],
              '@odata.deltaLink': `${G}/delta?token=abc`,
            })
          : HttpResponse.json({
              value: [{ id: 'm1' }],
              '@odata.nextLink': `${G}/users/quotes%40kcs.ae/mailFolders/inbox/messages/delta?page=2`,
            });
      }),
      http.get(`${G}/users/:user/messages/:id`, ({ params }) =>
        HttpResponse.json(message(String(params.id))),
      ),
    );
    const r = await reader().listNewMessages(null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.nextCursor).toBe(`${G}/delta?token=abc`);
    expect(r.value.more).toBe(false);
    expect(r.value.messages.map((m) => m.externalId)).toEqual(['m1', 'm2']);
    const m = r.value.messages[0]!;
    expect(m).toMatchObject({
      internetMessageId: '<m1@bluewave.in>',
      threadExternalId: 'conv-1',
      from: { address: 'sana@bluewave-logistics.in', name: 'Sana Iyer' },
      to: ['quotes@kcs.ae'],
      bodyHtml: '<p>Please find attached.</p>',
      headers: { 'in-reply-to': '<root@kcs.ae>' },
    });
    // The attached email comes back as MIME; links to OneDrive are not files.
    expect(m.attachments.map((a) => [a.filename, a.contentType])).toEqual([
      ['invoice.pdf', 'application/pdf'],
      ['Fwd booking.eml', 'message/rfc822'],
    ]);
    expect(m.raw?.extension).toBe('json');
    expect(seen[0]).toContain('/users/quotes%40kcs.ae/mailFolders/inbox/messages/delta?$select=id');
  });

  it('continues from the stored delta link and reads attachment bytes', async () => {
    server.use(
      http.get(`${G}/delta`, () =>
        HttpResponse.json({ value: [], '@odata.deltaLink': `${G}/delta?token=next` }),
      ),
      http.get(`${G}/users/:user/messages/:id/attachments/:att/$value`, () =>
        HttpResponse.arrayBuffer(new Uint8Array([37, 80, 68, 70]).buffer),
      ),
    );
    const r = await reader().listNewMessages(`${G}/delta?token=abc`);
    expect(r).toEqual({
      ok: true,
      value: { messages: [], nextCursor: `${G}/delta?token=next`, more: false },
    });
    const bytes = await reader().getAttachment('m1', 'att-1');
    expect(bytes).toEqual({ ok: true, value: new Uint8Array([37, 80, 68, 70]) });
  });

  it.each([
    [410, '{"error":{"code":"SyncStateNotFound"}}', 'cursor_expired', true],
    [401, 'unauthorized', 'not_configured', false],
    [429, 'slow down', 'unavailable', true],
    [503, 'busy', 'unavailable', true],
  ] as const)('maps HTTP %d to %s', async (status, body, kind, retryable) => {
    server.use(http.get(`${G}/delta`, () => HttpResponse.text(body, { status })));
    expect(await reader().listNewMessages(`${G}/delta?token=abc`)).toMatchObject({
      ok: false,
      error: { kind, retryable },
    });
  });

  it('a first sync reads only the window, never the whole mailbox (B52)', async () => {
    let filter: string | null = null;
    server.use(
      http.get(`${G}/users/:user/mailFolders/inbox/messages/delta`, ({ request }) => {
        filter = new URL(request.url).searchParams.get('$filter');
        return HttpResponse.json({ value: [], '@odata.deltaLink': `${G}/delta?t=1` });
      }),
    );
    await reader().listNewMessages(null, { since: new Date('2026-10-20T05:46:00Z') });
    expect(filter).toBe('receivedDateTime ge 2026-10-20T05:46:00.000Z');
  });

  it('a message Graph refuses to read is skipped, an outage is not', async () => {
    server.use(
      http.get(`${G}/delta`, () =>
        HttpResponse.json({ value: [{ id: 'odd' }, { id: 'm1' }], '@odata.deltaLink': `${G}/delta?t=2` }),
      ),
      http.get(`${G}/users/:user/messages/:id`, ({ params }) =>
        params.id === 'odd'
          ? HttpResponse.json({ error: {} }, { status: 400 })
          : HttpResponse.json(message('m1')),
      ),
    );
    const r = await reader().listNewMessages(`${G}/delta?token=abc`);
    expect(r.ok && r.value.messages.map((m) => m.externalId)).toEqual(['m1']);
    server.use(http.get(`${G}/users/:user/messages/:id`, () => HttpResponse.text('busy', { status: 503 })));
    expect(await reader().listNewMessages(`${G}/delta?token=abc`)).toMatchObject({
      ok: false,
      error: { retryable: true },
    });
  });

  it('skips a message deleted before it was read (edge case 15)', async () => {
    server.use(
      http.get(`${G}/delta`, () =>
        HttpResponse.json({ value: [{ id: 'x' }], '@odata.deltaLink': `${G}/delta?t=1` }),
      ),
      http.get(`${G}/users/:user/messages/:id`, () => HttpResponse.json({ error: {} }, { status: 404 })),
    );
    expect(await reader().listNewMessages(`${G}/delta?token=abc`)).toMatchObject({
      ok: true,
      value: { messages: [] },
    });
  });

  it('a revoked consent is a configuration problem, a network failure a retry', async () => {
    const revoked = new GraphMailboxReader({
      mailbox: 'q@kcs.ae',
      getAccessToken: async () =>
        Promise.reject(Object.assign(new Error('AADSTS65001'), { permanent: true })),
      traceId: 't',
    });
    expect(await revoked.listNewMessages(null)).toMatchObject({
      ok: false,
      error: { kind: 'not_configured', retryable: false },
    });
    const flaky = new GraphMailboxReader({
      mailbox: 'q@kcs.ae',
      getAccessToken: async () => Promise.reject(Object.assign(new Error('timeout'), { permanent: false })),
      traceId: 't',
    });
    expect(await flaky.listNewMessages(null)).toMatchObject({
      ok: false,
      error: { kind: 'unavailable', retryable: true },
    });
  });
});

describe('Graph subscriptions and app tokens', () => {
  const config = { getAccessToken: async () => 'tok', traceId: 't' };

  it('creates a subscription for new inbox messages with our client state', async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.post(`${G}/subscriptions`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { id: 'sub-1', expirationDateTime: '2026-10-30T05:00:00Z' },
          { status: 201 },
        );
      }),
    );
    const r = await createSubscription(config, {
      mailbox: 'quotes@kcs.ae',
      notificationUrl: 'https://app.usemarsa.com/api/webhooks/graph',
      clientState: 'secret-state',
      expiresAt: new Date('2026-10-30T05:00:00Z'),
    });
    expect(r).toEqual({ ok: true, value: { id: 'sub-1', expiresAt: new Date('2026-10-30T05:00:00Z') } });
    expect(body).toMatchObject({
      changeType: 'created',
      resource: "users/quotes@kcs.ae/mailFolders('inbox')/messages",
      clientState: 'secret-state',
    });
  });

  it('renews, and reports a subscription Graph no longer has', async () => {
    server.use(
      http.patch(`${G}/subscriptions/:id`, ({ params }) =>
        params.id === 'sub-1'
          ? HttpResponse.json({ expirationDateTime: '2026-11-02T05:00:00Z' })
          : HttpResponse.json({ error: {} }, { status: 404 }),
      ),
    );
    expect(await renewSubscription(config, 'sub-1', new Date('2026-11-02T05:00:00Z'))).toEqual({
      ok: true,
      value: { expiresAt: new Date('2026-11-02T05:00:00Z') },
    });
    expect(await renewSubscription(config, 'sub-x', new Date())).toEqual({ ok: true, value: { gone: true } });
  });

  it('gets app-only tokens per directory and caches them', async () => {
    let calls = 0;
    server.use(
      http.post('https://login.test/:dir/oauth2/v2.0/token', async ({ request, params }) => {
        calls++;
        const form = new URLSearchParams(await request.text());
        expect(form.get('grant_type')).toBe('client_credentials');
        expect(form.get('scope')).toBe('https://graph.microsoft.com/.default');
        return params.dir === 'revoked'
          ? HttpResponse.json({ error: 'invalid_client' }, { status: 401 })
          : HttpResponse.json({ access_token: `tok-${String(params.dir)}`, expires_in: 3600 });
      }),
    );
    const tokens = new GraphTokenProvider({
      clientId: 'app',
      clientSecret: 's',
      authorityBase: 'https://login.test',
    });
    expect(await tokens.token('dir-1')).toBe('tok-dir-1');
    expect(await tokens.token('dir-1')).toBe('tok-dir-1');
    expect(calls).toBe(1);
    await expect(tokens.token('revoked')).rejects.toMatchObject({ permanent: true });
  });

  it('builds the sign-in and admin consent links and verifies client states', () => {
    const consent = new URL(
      adminConsentUrl({
        clientId: 'app',
        redirectUri: 'https://app.usemarsa.com/cb',
        state: 'st',
        directoryId: DIR,
      }),
    );
    expect(consent.pathname).toBe(`/${DIR}/v2.0/adminconsent`);
    expect(consent.searchParams.get('state')).toBe('st');
    const signIn = new URL(
      signInUrl({ clientId: 'app', redirectUri: 'https://app.usemarsa.com/cb', state: 's', nonce: 'n' }),
    );
    expect(signIn.pathname).toBe('/organizations/oauth2/v2.0/authorize');
    expect(signIn.searchParams.get('nonce')).toBe('n');
    const state = graphClientState('server-secret-0123456789abcdef0123', 'mailbox-1');
    expect(verifyGraphClientState('server-secret-0123456789abcdef0123', 'mailbox-1', state)).toBe(true);
    expect(verifyGraphClientState('server-secret-0123456789abcdef0123', 'mailbox-2', state)).toBe(false);
    expect(verifyGraphClientState('server-secret-0123456789abcdef0123', 'mailbox-1', undefined)).toBe(false);
  });

  describe('verified sign-in (B52)', () => {
    const now = new Date('2026-10-27T05:46:00Z');
    const idToken = (claims: Record<string, unknown>) =>
      `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
    const good = {
      aud: 'app',
      nonce: 'n-1',
      exp: now.getTime() / 1000 + 600,
      tid: DIR,
      iss: `https://login.microsoftonline.com/${DIR}/v2.0`,
      name: 'Khalid Al Suwaidi',
      preferred_username: 'khalid@kcs.ae',
    };
    const redeem = (claims: Record<string, unknown>) => {
      server.use(
        http.post('https://login.test/organizations/oauth2/v2.0/token', async ({ request }) => {
          const form = new URLSearchParams(await request.text());
          expect(form.get('grant_type')).toBe('authorization_code');
          expect(form.get('client_secret')).toBe('s');
          return HttpResponse.json({ id_token: idToken(claims) });
        }),
      );
      return redeemSignIn(
        { clientId: 'app', clientSecret: 's', authorityBase: 'https://login.test' },
        { code: 'c', redirectUri: 'https://app.usemarsa.com/cb', nonce: 'n-1', now },
      );
    };

    it('returns the directory the person signed in to', async () =>
      expect(await redeem(good)).toEqual({
        directoryId: DIR,
        name: 'Khalid Al Suwaidi',
        username: 'khalid@kcs.ae',
      }));

    it.each([
      ['another audience', { aud: 'other-app' }],
      ['a replayed nonce', { nonce: 'n-0' }],
      ['an expired token', { exp: now.getTime() / 1000 - 1 }],
      ['an issuer of another directory', { iss: 'https://login.microsoftonline.com/someone-else/v2.0' }],
    ])('refuses %s', async (_name, change) => {
      await expect(redeem({ ...good, ...change })).rejects.toMatchObject({ permanent: true });
    });

    it('reads the verified domains', async () => {
      server.use(
        http.get(`${G}/organization`, () =>
          HttpResponse.json({
            value: [{ verifiedDomains: [{ name: 'KCS.ae' }, { name: 'kcs.onmicrosoft.com' }] }],
          }),
        ),
      );
      expect(await verifiedDomains('tok')).toEqual(['kcs.ae', 'kcs.onmicrosoft.com']);
    });
  });
});

describe('Gmail inbox (behind configuration)', () => {
  const B = 'https://gmail.test/me';
  const gmail = () => new GmailMailboxReader({ getAccessToken: async () => 'g-tok', baseUrl: B });
  const rawMail = Buffer.from(
    'From: Sana Iyer <sana@bluewave-logistics.in>\r\nTo: ops@kcs.ae\r\nSubject: KCS-10342 B/L\r\n' +
      'Message-ID: <g1@bluewave.in>\r\nAuto-Submitted: no\r\nDate: Tue, 27 Oct 2026 05:30:00 +0000\r\n' +
      'Content-Type: text/plain\r\n\r\nB/L MEDU7724519 attached.\r\n',
  ).toString('base64url');

  it('starts from the current history id without reading old mail', async () => {
    server.use(http.get(`${B}/profile`, () => HttpResponse.json({ historyId: '1000' })));
    expect(await gmail().listNewMessages(null)).toEqual({
      ok: true,
      value: { messages: [], nextCursor: '1000', more: false },
    });
  });

  it('lists added inbox messages since the history id and parses them raw', async () => {
    server.use(
      http.get(`${B}/history`, ({ request }) => {
        const q = new URL(request.url).searchParams;
        expect(q.get('startHistoryId')).toBe('1000');
        expect(q.get('labelId')).toBe('INBOX');
        return HttpResponse.json({
          history: [
            { messagesAdded: [{ message: { id: 'g1', threadId: 't1' } }] },
            { messagesAdded: [{ message: { id: 'g1', threadId: 't1' } }] },
          ],
          historyId: '1005',
        });
      }),
      http.get(`${B}/messages/:id`, () => HttpResponse.json({ raw: rawMail, threadId: 't1' })),
    );
    const r = await gmail().listNewMessages('1000');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.nextCursor).toBe('1005');
    expect(r.value.messages).toHaveLength(1);
    expect(r.value.messages[0]).toMatchObject({
      externalId: 'g1',
      threadExternalId: 't1',
      internetMessageId: '<g1@bluewave.in>',
      subject: 'KCS-10342 B/L',
      from: { address: 'sana@bluewave-logistics.in', name: 'Sana Iyer' },
      headers: { 'message-id': '<g1@bluewave.in>', 'auto-submitted': 'no' },
    });
    expect(r.value.messages[0]!.bodyText).toContain('MEDU7724519');
  });

  it('a long history continues from the next page, never from the start (B52)', async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.get(`${B}/history`, ({ request }) => {
        const token = new URL(request.url).searchParams.get('pageToken');
        seen.push(token);
        return HttpResponse.json({ history: [], nextPageToken: `p${seen.length}`, historyId: '1500' });
      }),
    );
    const limited = new GmailMailboxReader({ getAccessToken: async () => 'g', baseUrl: B, maxPages: 2 });
    const first = await limited.listNewMessages('1000');
    expect(first).toMatchObject({ ok: true, value: { nextCursor: '1000|p2', more: true } });
    await limited.listNewMessages('1000|p2');
    expect(seen).toEqual([null, 'p1', 'p2', 'p3']);
  });

  it('an expired history id starts over', async () => {
    server.use(http.get(`${B}/history`, () => HttpResponse.json({ error: {} }, { status: 404 })));
    expect(await gmail().listNewMessages('1')).toMatchObject({
      ok: false,
      error: { kind: 'cursor_expired' },
    });
  });

  it('refreshes the access token, and reports a revoked refresh token as permanent', async () => {
    server.use(
      http.post('https://oauth.test/token', async ({ request }) => {
        const form = new URLSearchParams(await request.text());
        return form.get('refresh_token') === 'good'
          ? HttpResponse.json({ access_token: 'g-access' })
          : HttpResponse.json({ error: 'invalid_grant' }, { status: 400 });
      }),
    );
    const creds = { clientId: 'c', clientSecret: 's', tokenUrl: 'https://oauth.test/token' };
    expect(await googleAccessToken({ ...creds, refreshToken: 'good' })).toBe('g-access');
    await expect(googleAccessToken({ ...creds, refreshToken: 'revoked' })).rejects.toMatchObject({
      permanent: true,
    });
  });
});
