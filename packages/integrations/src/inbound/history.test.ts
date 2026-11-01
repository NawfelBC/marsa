import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { archiveKind, archiveSentSenders, folderOf, readArchivePage } from './archive';
import { GmailMailboxReader } from './gmail';
import { GraphMailboxReader } from './graph';

// Past emails (M14): the archive reader (folders, .msg, zip bombs, mbox escaping, paging) and the
// requests the Graph and Gmail readers make to list a folder's history.

const eml = (subject: string, body = 'Hello') =>
  new TextEncoder().encode(
    `From: A <a@x.example>\r\nTo: b@y.example\r\nSubject: ${subject}\r\nMessage-ID: <${subject.replace(/\W/g, '')}@x>\r\n\r\n${body}\r\n`,
  );

function zip(files: Array<{ name: string; bytes: Uint8Array; store?: boolean }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const z = new Zip((e, chunk) => {
    if (e) throw e;
    chunks.push(chunk);
  });
  for (const f of files) {
    const entry = f.store ? new ZipPassThrough(f.name) : new ZipDeflate(f.name, { level: 6 });
    z.add(entry);
    entry.push(f.bytes, true);
  }
  z.end();
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

describe('folderOf', () => {
  it.each([
    ['Kanzara Cargo/Sent Items/RE quote.eml', 'sent'],
    ['Inbox/rates.eml', 'inbox'],
    ['export/Sent/x.eml', 'sent'],
    ['العناصر المرسلة/x.eml', 'sent'],
    ['Inbox/Sent Items/x.eml', 'sent'],
    ['misc/x.eml', null],
    ['x.eml', null],
  ])('%s → %s', (path, folder) => expect(folderOf(path)).toBe(folder));
});

describe('readArchivePage (.zip of .eml)', () => {
  const archive = zip([
    { name: 'Inbox/', bytes: new Uint8Array() },
    { name: 'Inbox/one.eml', bytes: eml('One') },
    { name: '__MACOSX/Inbox/._one.eml', bytes: eml('junk') },
    { name: 'Inbox/two.msg', bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) },
    { name: 'Sent Items/three.eml', bytes: eml('Three'), store: true },
    { name: 'notes.txt', bytes: new TextEncoder().encode('hi') },
  ]);

  it('knows a zip by its signature', () => {
    expect(archiveKind('export.bin', archive)).toBe('zip');
    expect(archiveKind('export.mbox', new TextEncoder().encode('From x'))).toBe('mbox');
    expect(archiveKind('photo.jpg', new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it('reads emails with their folder, reports .msg and other files, skips system litter', () => {
    const page = readArchivePage(archive, 'zip', { from: 0, limit: 50 });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.entries.map((e) => [e.path, e.folder])).toEqual([
      ['Inbox/one.eml', 'inbox'],
      ['Sent Items/three.eml', 'sent'],
    ]);
    expect(new TextDecoder().decode(page.value.entries[1]!.bytes)).toContain('Subject: Three');
    expect(page.value.issues.map((i) => i.path)).toEqual(['Inbox/two.msg', 'notes.txt']);
    expect(page.value.issues[0]!.message).toMatch(/\.msg files cannot be read/);
    expect(page.value).toMatchObject({ next: null, total: 4 });
  });

  it('pages through the archive', () => {
    const first = readArchivePage(archive, 'zip', { from: 0, limit: 2 });
    expect(first.ok && first.value.next).toBe(2);
    const second = readArchivePage(archive, 'zip', { from: 2, limit: 2 });
    expect(second.ok && second.value.entries.map((e) => e.path)).toEqual(['Sent Items/three.eml']);
    expect(second.ok && second.value.next).toBeNull();
  });

  // 31 MB through the compressor and back: close to the default 5 s on a CI runner.
  it('refuses an email that unpacks past 30 MB without unpacking it all', () => {
    const bomb = zip([{ name: 'Inbox/huge.eml', bytes: new Uint8Array(31 * 1024 * 1024) }]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const page = readArchivePage(bomb, 'zip', { from: 0, limit: 10 });
    expect(page.ok && page.value.issues).toEqual([
      { path: 'Inbox/huge.eml', message: 'The email is over 30 MB: skipped' },
    ]);
  }, 30_000);

  it('refuses a damaged zip', () => {
    const page = readArchivePage(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), 'zip', {
      from: 0,
      limit: 10,
    });
    expect(page).toMatchObject({ ok: false, error: { reason: 'corrupt' } });
  });
});

describe('archiveSentSenders (pilot readiness)', () => {
  it("whoever sent the Sent folder's emails is the forwarder, before a single user of theirs exists", () => {
    const sent = (from: string, subject: string) =>
      new TextEncoder().encode(
        `From: ${from}\r\nTo: c@customer.example\r\nSubject: ${subject}\r\n\r\nPrice.\r\n`,
      );
    const archive = zip([
      { name: 'Export/Inbox/1.eml', bytes: eml('RFQ') },
      { name: 'Export/Sent Items/1.eml', bytes: sent('Pricing <pricing@saqr.example>', 'RE: RFQ') },
      { name: 'Export/Sent Items/2.eml', bytes: sent('ops@saqr.example', 'RE: RFQ 2') },
      { name: 'Export/Sent Items/3.eml', bytes: sent('"Pricing" <PRICING@saqr.example>', 'RE: RFQ 3') },
    ]);
    expect([...archiveSentSenders(archive, 'zip')].sort()).toEqual([
      'ops@saqr.example',
      'pricing@saqr.example',
    ]);
    expect([...archiveSentSenders(zip([{ name: 'Inbox/1.eml', bytes: eml('x') }]), 'zip')]).toEqual([]);
  });
});

describe('readArchivePage (.mbox)', () => {
  const mbox = new Uint8Array([
    ...new TextEncoder().encode(
      'From a@x Mon Oct 12 08:00:00 2026\nX-Gmail-Labels: Sent,Important\nSubject: Quote\n\nprice AED 5,816\n>From the desk\n>>From two\n\n' +
        'From b@y Mon Oct 12 09:00:00 2026\nX-Gmail-Labels: Inbox\nSubject: Rates\n\nFrom here on is not a separator\n',
    ),
    // An 8-bit byte that windows-1252 would turn into another one.
    0x80,
    0x0a,
  ]);

  it('splits on separator lines, un-escapes ">From ", keeps 8-bit bytes and reads Gmail labels', () => {
    const page = readArchivePage(mbox, 'mbox', { from: 0, limit: 10 });
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.entries.map((e) => e.folder)).toEqual(['sent', 'inbox']);
    const first = new TextDecoder().decode(page.value.entries[0]!.bytes);
    expect(first.startsWith('X-Gmail-Labels')).toBe(true);
    expect(first).toContain('\nFrom the desk\n>From two\n');
    const second = page.value.entries[1]!.bytes;
    expect(new TextDecoder().decode(second)).toContain('From here on is not a separator');
    expect(second.at(-2)).toBe(0x80);
  });

  it('refuses a file that is not an mbox', () => {
    expect(readArchivePage(new TextEncoder().encode('hello'), 'mbox', { from: 0, limit: 5 })).toMatchObject({
      ok: false,
      error: { reason: 'unsupported' },
    });
  });
});

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('Graph history (Inbox and Sent Items)', () => {
  const G = 'https://graph.microsoft.com/v1.0';
  const reader = () =>
    new GraphMailboxReader({ mailbox: 'quotes@kcs.ae', getAccessToken: async () => 'tok', traceId: 't' });
  const msg = (id: string) => ({
    id,
    subject: `S ${id}`,
    receivedDateTime: '2026-10-12T05:30:00Z',
    from: { emailAddress: { address: 'quotes@kcs.ae' } },
    toRecipients: [{ emailAddress: { address: 'buyer@cust.example' } }],
    body: { contentType: 'text', content: 'AED 5,816 all-in' },
  });

  it('reads sentitems newest first within the window, page by page', async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${G}/users/quotes%40kcs.ae/mailFolders/sentitems/messages`, ({ request }) => {
        const url = new URL(request.url);
        seen.push(url.search);
        if (url.searchParams.get('$skiptoken') === '2') return HttpResponse.json({ value: [{ id: 'm2' }] });
        expect(url.searchParams.get('$filter')).toBe(
          'receivedDateTime ge 2026-07-29T00:00:00.000Z and receivedDateTime lt 2026-10-20T00:00:00.000Z',
        );
        expect(url.searchParams.get('$orderby')).toBe('receivedDateTime desc');
        return HttpResponse.json({
          value: [{ id: 'm1' }],
          '@odata.nextLink': `${G}/users/quotes%40kcs.ae/mailFolders/sentitems/messages?$skiptoken=2`,
        });
      }),
      http.get(`${G}/users/quotes%40kcs.ae/messages/:id`, ({ params }) =>
        HttpResponse.json(msg(String(params.id))),
      ),
    );
    const one = await new GraphMailboxReader({
      mailbox: 'quotes@kcs.ae',
      getAccessToken: async () => 'tok',
      traceId: 't',
      maxPages: 1,
    }).listHistory('sent', null, {
      since: new Date('2026-07-29T00:00:00Z'),
      before: new Date('2026-10-20T00:00:00Z'),
    });
    expect(one.ok && one.value.messages.map((m) => m.externalId)).toEqual(['m1']);
    expect(one.ok && one.value.more).toBe(true);
    const two = await reader().listHistory('sent', one.ok ? one.value.nextCursor : null, {
      since: new Date('2026-07-29T00:00:00Z'),
    });
    expect(two.ok && two.value).toMatchObject({ more: false, nextCursor: '' });
    expect(two.ok && two.value.messages[0]!.bodyText).toBe('AED 5,816 all-in');
    expect(seen).toHaveLength(2);
  });

  it('reads the inbox folder for inbox history', async () => {
    server.use(
      http.get(`${G}/users/quotes%40kcs.ae/mailFolders/inbox/messages`, () =>
        HttpResponse.json({ value: [] }),
      ),
    );
    const r = await reader().listHistory('inbox', null, { since: new Date('2026-10-01T00:00:00Z') });
    expect(r).toEqual({ ok: true, value: { messages: [], nextCursor: '', more: false } });
  });
});

describe('Gmail history (INBOX and SENT labels)', () => {
  const B = 'https://gmail.test/me';
  const raw = Buffer.from(
    'From: Ops <ops@kcs.ae>\r\nTo: buyer@cust.example\r\nSubject: Q-1180\r\nMessage-ID: <q@kcs.ae>\r\n\r\nAED 5,816\r\n',
  ).toString('base64url');

  it('queries by date and label, and pages with the page token', async () => {
    server.use(
      http.get(`${B}/messages`, ({ request }) => {
        const q = new URL(request.url).searchParams;
        expect(q.get('labelIds')).toBe('SENT');
        expect(q.get('q')).toBe('after:1785283200');
        if (q.get('pageToken') === 'p2') return HttpResponse.json({ messages: [] });
        return HttpResponse.json({ messages: [{ id: 'g1', threadId: 't1' }], nextPageToken: 'p2' });
      }),
      http.get(`${B}/messages/g1`, () => HttpResponse.json({ raw, threadId: 't1' })),
    );
    const gmail = new GmailMailboxReader({ getAccessToken: async () => 'g', baseUrl: B });
    const first = await gmail.listHistory('sent', null, { since: new Date('2026-07-29T00:00:00Z') });
    expect(first.ok && first.value).toMatchObject({ nextCursor: 'p2', more: true });
    expect(first.ok && first.value.messages[0]!.subject).toBe('Q-1180');
    const second = await gmail.listHistory('sent', 'p2', { since: new Date('2026-07-29T00:00:00Z') });
    expect(second.ok && second.value).toMatchObject({ messages: [], more: false });
  });
});
