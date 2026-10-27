import { newTraceId } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStorage } from '../storage/fake';
import { deliverDemoEmail } from './demo';
import { ingestEmail, MAX_ATTACHMENTS_PER_MESSAGE } from './ingest';
import type { InboundEmail } from './types';

// Storing inbound mail (02 §3.1 step 1 and edge cases 1, 8, 10): once, with real attachments in storage,
// noise skipped, attached emails unpacked once, HTML sanitised, the raw message kept.

const db = testDb();
afterAll(() => db.close());
let t: TestTenant;
let connectionId: string;

beforeAll(async () => {
  t = await createTestTenant(db, { isDemo: true });
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
    .returning({ id: schema.connections.id });
  connectionId = c!.id;
});

const bytes = (s: string) => new TextEncoder().encode(s);

const email = (over: Partial<InboundEmail> = {}): InboundEmail => ({
  externalId: newTraceId(),
  internetMessageId: `<${newTraceId()}@bluewave.in>`,
  threadExternalId: 'conv-1',
  from: { address: 'Sana@Bluewave-Logistics.in', name: 'Sana Iyer' },
  to: ['ops@kcs.ae'],
  cc: [],
  subject: 'KCS-10318 documents',
  bodyText: null,
  bodyHtml: '<p>Please find <b>attached</b>.</p><script>alert(1)</script>',
  receivedAt: new Date('2026-10-27T05:30:00Z'),
  headers: { 'in-reply-to': '<root@kcs.ae>' },
  attachments: [],
  raw: { contentType: 'application/json', extension: 'json', bytes: bytes('{"id":"x"}') },
  ...over,
});

const filesOf = (messageId: string) =>
  rawDb(db).select().from(schema.files).where(eq(schema.files.messageId, messageId));

describe('ingestEmail', () => {
  it('stores the message once, sanitised, with its raw copy, however often it is delivered', async () => {
    const storage = new FakeStorage();
    const mail = email();
    const first = await ingestEmail({ scope: t.scope, storage }, { connectionId, mailboxId: null }, mail);
    const again = await ingestEmail({ scope: t.scope, storage }, { connectionId, mailboxId: null }, mail);
    const third = await ingestEmail({ scope: t.scope, storage }, { connectionId, mailboxId: null }, mail);
    expect(first.created).toBe(true);
    for (const repeat of [again, third])
      expect(repeat).toMatchObject({ id: first.id, created: false, status: 'new' });
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, first.id));
    expect(m).toMatchObject({
      fromAddress: 'sana@bluewave-logistics.in',
      bodyHtmlSanitized: '<p>Please find <b>attached</b>.</p>',
      bodyText: 'Please find attached.',
      headers: { 'in-reply-to': '<root@kcs.ae>' },
      status: 'new',
    });
    expect(storage.objects.has(m!.rawStorageKey!)).toBe(true);
  });

  it('keeps real attachments, skips signature logos and invites, and fetches bytes when needed', async () => {
    const storage = new FakeStorage();
    const fetched: string[] = [];
    const reader = {
      adapter: 'test',
      listNewMessages: async () => ({
        ok: true as const,
        value: { messages: [], nextCursor: '', more: false },
      }),
      getAttachment: async (_m: string, id: string) => (
        fetched.push(id),
        { ok: true as const, value: bytes('%PDF-lazy') }
      ),
    };
    const { id } = await ingestEmail(
      { scope: t.scope, storage, reader },
      { connectionId, mailboxId: null },
      email({
        attachments: [
          {
            id: null,
            filename: 'packing-list.pdf',
            contentType: 'application/pdf',
            sizeBytes: 9,
            isInline: false,
            contentId: null,
            bytes: bytes('%PDF-1.7'),
          },
          {
            id: 'lazy',
            filename: 'invoice.pdf',
            contentType: 'application/pdf',
            sizeBytes: 9,
            isInline: false,
            contentId: null,
            bytes: null,
          },
          {
            id: null,
            filename: 'image001.png',
            contentType: 'image/png',
            sizeBytes: 3_000,
            isInline: true,
            contentId: 'logo',
            bytes: bytes('png'),
          },
          {
            id: null,
            filename: 'invite.ics',
            contentType: 'text/calendar',
            sizeBytes: 100,
            isInline: false,
            contentId: null,
            bytes: bytes('BEGIN:VCALENDAR'),
          },
        ],
      }),
    );
    const files = await filesOf(id);
    expect(files.map((f) => f.filename).sort()).toEqual(['invoice.pdf', 'packing-list.pdf']);
    expect(fetched).toEqual(['lazy']);
    for (const f of files) {
      expect(f.source).toBe('email_attachment');
      expect(storage.objects.get(f.storageKey)?.bytes.byteLength).toBe(f.sizeBytes);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('unpacks an attached email once: its text joins the body, its files become attachments (edge case 10)', async () => {
    const inner =
      'From: Ms. Chen <chen@hengda.cn>\r\nTo: sana@bluewave-logistics.in\r\nSubject: Commercial invoice\r\n' +
      'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\n' +
      'Signed invoice for MSCU6612083 attached.\r\n--b1\r\nContent-Type: application/pdf\r\n' +
      'Content-Disposition: attachment; filename="CI-2210.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
      `${Buffer.from('%PDF-inner').toString('base64')}\r\n--b1--\r\n`;
    const { id } = await ingestEmail(
      { scope: t.scope, storage: new FakeStorage() },
      { connectionId, mailboxId: null },
      email({
        bodyHtml: '<p>FYI, see the forwarded email.</p>',
        attachments: [
          {
            id: null,
            filename: 'Commercial invoice.eml',
            contentType: 'message/rfc822',
            sizeBytes: inner.length,
            isInline: false,
            contentId: null,
            bytes: bytes(inner),
          },
        ],
      }),
    );
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m!.bodyText).toContain('--- Attached email: Commercial invoice ---');
    expect(m!.bodyText).toContain('MSCU6612083');
    expect((await filesOf(id)).map((f) => f.filename)).toEqual(['CI-2210.pdf']);
  });

  it('delivers demo emails through the same ingestion, into the demo mailbox', async () => {
    const r = await deliverDemoEmail(
      { scope: t.scope, storage: new FakeStorage() },
      email({ subject: 'Rates please' }),
    );
    expect(r?.created).toBe(true);
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, r!.id));
    expect(m).toMatchObject({ connectionId, subject: 'Rates please' });
    const other = await createTestTenant(db);
    expect(await deliverDemoEmail({ scope: other.scope, storage: new FakeStorage() }, email())).toBeNull();
  });

  it('an attachment that cannot be downloaded never blocks the email (B52)', async () => {
    const reader = {
      adapter: 'test',
      listNewMessages: async () => ({
        ok: true as const,
        value: { messages: [], nextCursor: '', more: false },
      }),
      getAttachment: async () => ({
        ok: false as const,
        error: { kind: 'rejected' as const, message: 'Graph refused the item (400)', retryable: false },
      }),
    };
    const { id, created } = await ingestEmail(
      { scope: t.scope, storage: new FakeStorage(), reader },
      { connectionId, mailboxId: null },
      email({
        attachments: [
          {
            id: 'event',
            filename: 'Meeting.eml',
            contentType: 'message/rfc822',
            sizeBytes: 900,
            isInline: false,
            contentId: null,
            bytes: null,
          },
          {
            id: null,
            filename: 'invoice.pdf',
            contentType: 'application/pdf',
            sizeBytes: 4,
            isInline: false,
            contentId: null,
            bytes: bytes('%PDF'),
          },
        ],
      }),
    );
    expect(created).toBe(true);
    expect((await filesOf(id)).map((f) => f.filename)).toEqual(['invoice.pdf']);
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m!.ingestNotes).toEqual([
      'Meeting.eml could not be downloaded: Attachment Meeting.eml: Graph refused the item (400)',
    ]);
  });

  it('stores at most 25 attachments per email; the rest get a note for a person (B122)', async () => {
    const pdf = (i: number) => ({
      id: null,
      filename: `doc-${i}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: 5,
      isInline: false,
      contentId: null,
      bytes: bytes(`%PDF${i}`),
    });
    const { id } = await ingestEmail(
      { scope: t.scope, storage: new FakeStorage() },
      { connectionId, mailboxId: null },
      email({ attachments: Array.from({ length: 40 }, (_, i) => pdf(i)) }),
    );
    expect(MAX_ATTACHMENTS_PER_MESSAGE).toBe(25);
    expect(await filesOf(id)).toHaveLength(25);
    const [m] = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m!.ingestNotes).toEqual([
      '15 more attachments were not read: Marsa reads up to 25 per email. A person needs to open the original email.',
    ]);
  });
});
