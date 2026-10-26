import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant } from '@marsa/db/testing';
import { encryptCredentials, FakeWhatsAppMediaClient } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { whatsappInboundJob } from './jobs/whatsapp-inbound';

// whatsapp.inbound (02 §3.1, §3.9): the Cloud API's messages reach the tenant whose number they were sent
// to; a customer goes to the Customer Service Officer, the owner to the Chief of Staff, a document photo
// is stored and read, and a webhook delivered twice is routed once.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const key = randomBytes(32).toString('base64');
const storage = new FakeStorage();
const sent: Array<{ job: string; data: Record<string, unknown> }> = [];
let tenantId = '';
const phoneNumberId = `pn-${newTraceId().slice(-8)}`;

const run = whatsappInboundJob({
  db,
  system: () => asSystem(db),
  storage,
  encryptionKey: key,
  log,
  send: async (job, data) => {
    sent.push({ job, data });
  },
  mediaClient: () =>
    new FakeWhatsAppMediaClient({
      'media-1': { bytes: new Uint8Array([37, 80, 68, 70]), mimeType: 'application/pdf' },
    }),
});

const job = (event: Record<string, unknown>) =>
  run({
    id: newTraceId(),
    name: 'whatsapp.inbound',
    data: {
      event: {
        phoneNumberId,
        to: '+97140000001',
        messageId: `wamid.${newTraceId()}`,
        from: '+971502220301',
        fromName: 'Daniel Costa',
        receivedAt: '2026-10-27T05:40:00.000Z',
        text: 'Where is my container?',
        media: null,
        ...event,
      },
    },
  } as unknown as Job<unknown>);

beforeAll(async () => {
  const t = await createTestTenant(db, { name: 'Cloud WhatsApp Co' });
  tenantId = t.id;
  await rawDb(db)
    .update(schema.users)
    .set({ whatsappPhone: '+971501112299' })
    .where(eq(schema.users.id, t.owner.id));
  await rawDb(db)
    .insert(schema.connections)
    .values({
      tenantId: t.id,
      kind: 'whatsapp',
      status: 'connected',
      displayName: 'WhatsApp',
      config: { phoneNumberId, phoneNumber: '+97140000001' },
      credentialsEncrypted: encryptCredentials(key, { accessToken: 'token' }),
    });
});

const inbound = () =>
  rawDb(db)
    .select({ id: schema.messages.id, body: schema.messages.bodyText })
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.tenantId, tenantId),
        eq(schema.messages.channel, 'whatsapp'),
        eq(schema.messages.direction, 'inbound'),
      ),
    );

describe('WhatsApp Cloud inbound', () => {
  it('a customer reaches the Customer Service Officer once, however often Meta delivers it', async () => {
    const messageId = `wamid.${newTraceId()}`;
    await job({ messageId });
    await job({ messageId });
    expect((await inbound()).filter((m) => m.body === 'Where is my container?')).toHaveLength(1);
    expect(sent.filter((s) => s.job === 'concierge.reply')).toHaveLength(1);
    expect(sent.find((s) => s.job === 'concierge.reply')!.data.tenantId).toBe(tenantId);
  });

  it('the owner’s reply goes to the Chief of Staff', async () => {
    await job({ from: '+971501112299', text: 'approve 1' });
    expect(sent.some((s) => s.job === 'brief.owner_reply' && s.data.text === 'approve 1')).toBe(true);
  });

  it('a document photo is stored and read; a number nobody registered is dropped', async () => {
    await job({
      text: 'the B/L',
      media: { id: 'media-1', mimeType: 'application/pdf', filename: 'BL.pdf', kind: 'document' },
    });
    expect(sent.some((s) => s.job === 'document.extract')).toBe(true);
    const before = sent.length;
    await job({ phoneNumberId: 'nobody' });
    expect(sent.length).toBe(before);
  });
});
