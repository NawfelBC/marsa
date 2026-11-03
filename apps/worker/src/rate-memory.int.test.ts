import { Writable } from 'node:stream';
import { promptRegistry, SpendCache, type AiRuntime, type LlmProvider } from '@marsa/ai';
import { fixedClock } from '@marsa/core/clock';
import { importProgress } from '@marsa/core/rate-memory';
import { newTraceId } from '@marsa/core/trace';
import { processMessage } from '@marsa/crew';
import {
  connect,
  forTenant,
  organizationsRepo,
  rateMemoryRepo,
  systemContext,
  type Db,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, type TestTenant } from '@marsa/db/testing';
import {
  buildEml,
  caseEmail,
  forwardedTwice,
  KANZARA,
  RATE_MEMORY_CASES,
  type RateMemoryCase,
} from '@marsa/fixtures';
import type { FileStorage, InboundEmail, MailboxReader, Notifier, StoredObject } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq, sql } from 'drizzle-orm';
import { Zip, ZipDeflate } from 'fflate';
import type { Job } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { messageReceivedJob } from './jobs/message-received';
import {
  BACKFILL_JOB,
  HISTORY_IMPORT_JOB,
  historyImportJob,
  mailBackfillJob,
  OBSERVE_JOB,
  ratesObserveJob,
} from './jobs/rate-memory';

// M14 history import, end to end on the worker's own handlers: an uploaded .zip of .eml files (Inbox and
// Sent Items folders) is stored as `upload` history, read (classified, never processed by the crew), and its
// prices become rate observations, each once; a mailbox backfill pages through Inbox and Sent Items. The
// AI is scripted from the fixtures' expected answers: the prompt's quality is the eval's and the shadow
// run's job; this test is about what code does with the answers, and what it never does.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const clock = fixedClock(new Date('2026-10-27T05:46:00Z'));
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };

class MemoryStorage implements FileStorage {
  readonly id = 'storage/memory';
  readonly objects = new Map<string, StoredObject>();
  async put(key: string, bytes: Uint8Array, contentType: string) {
    this.objects.set(key, { bytes, contentType });
  }
  async get(key: string) {
    return this.objects.get(key) ?? null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}
const storage = new MemoryStorage();

const REQUEST = {
  subject: 'Rate request 2x20GP Qingdao to Jebel Ali',
  body: 'Hello, please quote 2 x 20GP Qingdao to Jebel Ali, ready next week. Thanks, Fatima',
};

/** The fixtures' expected observations as the model would return them, grounded in the email text. */
function scriptedAnswer(promptKey: string, input: Record<string, unknown>): unknown {
  if (promptKey === 'message.classify') {
    const subject = String(input.subject ?? '');
    const classification =
      subject === REQUEST.subject
        ? 'quote_request'
        : /freight weekly/i.test(subject)
          ? 'marketing'
          : /go ahead|^re: rate request 1x40hc shanghai - jebel ali \| q-1180$/i.test(subject) &&
              String(input.bodyText).includes('go ahead')
            ? 'booking'
            : 'rate_reply';
    return {
      classification,
      confidence: 0.95,
      language: 'en',
      isAutoReply: false,
      urgency: 'normal',
      references: [],
      summary: 'An email.',
      notes: null,
    };
  }
  if (promptKey === 'rates.extract_observations') {
    const c = RATE_MEMORY_CASES.find((x) => x.subject === input.subject);
    const text = [input.subject, input.bodyText, input.attachmentsText ?? ''].join('\n');
    const F = (value: unknown) => ({ value, confidence: 0.95, source: { quote: text, page: null } });
    const names: Record<string, string> = {
      CNSHA: 'Shanghai',
      CNNGB: 'Ningbo',
      AEJEA: 'Jebel Ali',
      SADMM: 'Dammam',
      AEDXB: 'Dubai',
      DEFRA: 'Frankfurt',
      SARUH: 'Riyadh',
      INNSA: 'Nhava Sheva',
      KEMBA: 'Mombasa',
    };
    const observations = (c?.expected ?? []).map((o) => ({
      kind: o.kind,
      foundIn: c?.attachments?.length ? 'attachment' : 'body',
      mode: o.mode,
      origin: F(names[o.originCode ?? ''] ?? null),
      originLocode: null,
      destination: F(names[o.destinationCode ?? ''] ?? null),
      destinationLocode: null,
      via: null,
      equipment: o.equipment,
      unit: o.unit,
      price: F(o.price),
      currency: F(o.currency),
      minCharge: null,
      transitDays: null,
      validFrom: null,
      validTo: {
        value: o.validTo ?? null,
        confidence: o.validTo ? 0.95 : 0,
        source: { quote: null, page: null },
      },
      party: null,
      surcharges: [],
      confidence: 0.95,
    }));
    return { hasPrices: observations.length > 0, observations, confidence: 0.95, notes: null };
  }
  throw new Error(`unexpected prompt ${promptKey}`);
}

const calls: string[] = [];
const provider = {
  id: 'scripted',
  supports: { pdfInput: true, imageInput: true, jsonSchema: true, thinking: false, maxInlineBytes: 1 },
  generateStructured: async (req: { meta?: { promptKey: string; input: Record<string, unknown> } }) => {
    calls.push(`${req.meta!.promptKey}|${String(req.meta!.input.subject ?? '')}`);
    const data = scriptedAnswer(req.meta!.promptKey, req.meta!.input);
    return {
      data,
      rawText: JSON.stringify(data),
      usage: { inputTokens: 10, outputTokens: 5 },
      model: 'fake:scripted',
      finishReason: 'STOP',
      latencyMs: 1,
    };
  },
  generateText: async () => {
    throw new Error('unused');
  },
  embed: async () => {
    throw new Error('unused');
  },
} as unknown as LlmProvider;
const ai: AiRuntime = {
  db,
  providers: { resolve: (tier) => ({ provider, model: 'fake:scripted', tier }) },
  registry: promptRegistry(),
  pricing: {},
  now: () => clock.now(),
  sleep: async () => undefined,
  spendCache: new SpendCache(0),
};

/** A tiny queue: the handlers' sends, run in order until nothing is left. */
function queue() {
  const pending: Array<{ name: JobName; data: Record<string, unknown> }> = [];
  const send = async (name: JobName, data: Record<string, unknown>) => {
    pending.push({ name, data });
  };
  const deps = { db, ai, storage, clock, log, send };
  const handlers: Partial<Record<JobName, (job: Job<unknown>) => Promise<void>>> = {
    [HISTORY_IMPORT_JOB]: historyImportJob(deps),
    [BACKFILL_JOB]: mailBackfillJob({ ...deps, readerFor: () => reader }),
    [OBSERVE_JOB]: ratesObserveJob(deps),
    'message.received': messageReceivedJob({
      db,
      ai,
      notifier,
      clock,
      log,
      retryLimit: 5,
      send: (name, payload, parent) =>
        send(name, { ...payload, tenantId: parent.tenantId, traceId: parent.traceId }),
    }),
  };
  const ran: JobName[] = [];
  return {
    send,
    ran,
    /** Runs what is queued; jobs named in `hold` wait in the queue for a later drain. */
    async drain(hold: readonly JobName[] = []) {
      const held: typeof pending = [];
      for (let i = 0; pending.length > 0 && i < 2_000; i++) {
        const next = pending.shift()!;
        if (hold.includes(next.name)) {
          held.push(next);
          continue;
        }
        const handler = handlers[next.name];
        // Anything else queued from history would be a crew action: recorded, never run.
        ran.push(next.name);
        if (handler)
          await handler({ id: newTraceId(), data: next.data, retryCount: 0 } as unknown as Job<unknown>);
      }
      pending.push(...held);
    },
  };
}

function zip(files: Array<{ name: string; bytes: Uint8Array }>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const z = new Zip((e, chunk) => {
    if (e) throw e;
    chunks.push(chunk);
  });
  for (const f of files) {
    const entry = new ZipDeflate(f.name, { level: 6 });
    z.add(entry);
    entry.push(f.bytes, true);
  }
  z.end();
  return new Uint8Array(Buffer.concat(chunks));
}

let t: TestTenant;
let other: TestTenant;
let scope: TenantDb;
let reader: MailboxReader;

const counts = async (tenantId: string) => {
  const n = async (table: string) =>
    Number(
      (
        await rawDb(db).execute<{ n: number }>(
          sql`select count(*)::int as n from ${sql.raw(table)} where tenant_id = ${tenantId}`,
        )
      ).rows[0]!.n,
    );
  return {
    quotes: await n('quotes'),
    approvals: await n('approvals'),
    tasks: await n('crew_tasks'),
    notifications: await n('notifications'),
    memory: await n('memory_items'),
    organizations: await n('organizations'),
    rateRequests: await n('rate_requests'),
    shipmentEvents: await n('shipment_events'),
  };
};

async function org(name: string, kind: 'partner_agent' | 'carrier' | 'customer', email: string) {
  await organizationsRepo.createOrganization(scope, { name, kind, emails: [email] });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Kanzara Cargo' });
  other = await createTestTenant(db);
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'pricing_officer'));
  await org('Sino Bridge Logistics', 'partner_agent', 'rates@sinobridge-logistics.example');
  await org('Gulf Consol LCL', 'partner_agent', 'offers@gulfconsol.example');
  await org('Orient Line', 'carrier', 'pricing@orientline.example');
  await org('Euro Air Partners', 'partner_agent', 'quotes@euroairpartners.example');
  await org('Al Noor Trading', 'customer', 'fatima@alnoor-trading.example');
  await org('Horizon Foods', 'customer', 'procurement@horizonfoods.example');
  await org('Desert Rose Electronics', 'customer', 'logistics@desertrose.example');
  // The tenant's own people: their domain marks sent mail and internal forwards (emails are unique
  // across tenants, so an earlier run's are moved aside first).
  await rawDb(db)
    .update(schema.users)
    .set({ email: sql`'old-' || gen_random_uuid() || '@kanzara-cargo.example'` })
    .where(
      sql`lower(${schema.users.email}) in ('imran@kanzara-cargo.example', 'reema@kanzara-cargo.example')`,
    );
  await rawDb(db)
    .insert(schema.users)
    .values([
      {
        tenantId: t.id,
        email: 'imran@kanzara-cargo.example',
        name: 'Imran Qureshi',
        role: 'staff',
        department: 'sales',
      },
      {
        tenantId: t.id,
        email: 'reema@kanzara-cargo.example',
        name: 'Reema Haddad',
        role: 'staff',
        department: 'sales',
      },
    ] as never);
});

async function exportZip(): Promise<Uint8Array> {
  const files: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const c of RATE_MEMORY_CASES as RateMemoryCase[]) {
    const { eml } = await caseEmail(c);
    files.push({
      name: `Kanzara Cargo/${c.direction === 'outbound' ? 'Sent Items' : 'Inbox'}/${c.slug}.eml`,
      bytes: eml,
    });
  }
  (await forwardedTwice()).forEach((bytes, i) =>
    files.push({ name: `Kanzara Cargo/Inbox/fwd-${i}.eml`, bytes }),
  );
  files.push({
    name: 'Kanzara Cargo/Inbox/request.eml',
    bytes: buildEml({
      from: { address: 'fatima@alnoor-trading.example', name: 'Fatima Al Noor' },
      to: [KANZARA.sales],
      subject: REQUEST.subject,
      date: new Date('2026-10-20T06:00:00Z'),
      messageId: '<req-qingdao@alnoor-trading.example>',
      text: REQUEST.body,
    }),
  });
  files.push({ name: 'Kanzara Cargo/Inbox/old.msg', bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]) });
  return zip(files);
}

async function upload(tenant: TestTenant, bytes: Uint8Array) {
  const s = forTenant(db, systemContext(tenant.id, newTraceId(), 'pricing_officer'));
  const key = `tenants/${tenant.id}/imports/${newTraceId()}.zip`;
  await storage.put(key, bytes, 'application/zip');
  const [file] = await rawDb(db)
    .insert(schema.files)
    .values({
      tenantId: tenant.id,
      storageKey: key,
      filename: 'kanzara-cargo-30d.zip',
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
      sha256: 'x',
      source: 'upload',
    })
    .returning({ id: schema.files.id });
  const connectionId = await rateMemoryRepo.importConnection(s);
  return rateMemoryRepo.createImport(s, {
    source: 'upload',
    connectionId,
    fileId: file!.id,
    filename: 'kanzara-cargo-30d.zip',
    days: 90,
    now: clock.now(),
  });
}

describe('uploaded export', () => {
  let importId: string;
  let before: Awaited<ReturnType<typeof counts>>;

  beforeAll(async () => {
    before = await counts(t.id);
    const imp = await upload(t, await exportZip());
    importId = imp.id;
    const q = queue();
    await q.send(HISTORY_IMPORT_JOB, { tenantId: t.id, traceId: newTraceId(), importId });
    await q.drain();
    // Only reading: the import, the classification and the observation, never another queue.
    expect([...new Set(q.ran)].sort()).toEqual([HISTORY_IMPORT_JOB, OBSERVE_JOB, 'message.received'].sort());
  });

  it('stores every email once as upload history, sent ones outbound, and reports the .msg', async () => {
    const rows = await rawDb(db)
      .select({
        subject: schema.messages.subject,
        source: schema.messages.source,
        direction: schema.messages.direction,
        status: schema.messages.status,
        ignoredReason: schema.messages.ignoredReason,
        classification: schema.messages.classification,
        importId: schema.messages.importId,
      })
      .from(schema.messages)
      .where(eq(schema.messages.tenantId, t.id));
    // 13 cases + 2 forwards + 1 request.
    expect(rows).toHaveLength(16);
    expect(rows.every((r) => r.source === 'upload' && r.importId === importId)).toBe(true);
    const sent = rows.filter((r) => r.direction === 'outbound').map((r) => r.subject);
    expect(sent.sort()).toEqual(
      RATE_MEMORY_CASES.filter((c) => c.direction === 'outbound')
        .map((c) => c.subject)
        .sort(),
    );
    // The original forwarded twice carries the rate sheet's Message-ID: both forwards are duplicates.
    expect(rows.filter((r) => r.ignoredReason === 'duplicate')).toHaveLength(2);
    // Sent quotes are marked by code once their price is read.
    expect(rows.filter((r) => r.classification === 'quote_sent')).toHaveLength(4);
    expect(rows.filter((r) => r.status === 'new')).toHaveLength(0);
    const imp = await rateMemoryRepo.getImport(scope, importId);
    expect(imp).toMatchObject({ status: 'done', messagesRead: 17, messagesStored: 16 });
    expect(imp!.errors.map((e) => e.item)).toEqual(['Kanzara Cargo/Inbox/old.msg']);
  });

  it('observes every expected price once, in its original currency, with its source', async () => {
    const { rows } = await rateMemoryRepo.listObservations(scope, { timeZone: 'Asia/Dubai', limit: 100 });
    const got = rows
      .map(
        (o) =>
          `${o.kind} ${o.mode} ${o.originCode}-${o.destinationCode} ${o.equipment ?? o.unit} ${o.currency} ${o.priceMinor} ${o.sourceKind}`,
      )
      .sort();
    const want = RATE_MEMORY_CASES.flatMap((c) =>
      c.expected.map(
        (o) =>
          `${o.kind} ${o.mode} ${o.originCode}-${o.destinationCode} ${o.equipment ?? o.unit} ${o.currency} ${Math.round(o.price * (o.currency === 'KWD' ? 1000 : 100))} ${o.sourceKind}`,
      ),
    ).sort();
    expect(got).toEqual(want);
    // A partner's price belongs to the partner; a sold one to the customer it was sent to.
    const sino = rows.find((o) => o.priceMinor === 284_000)!;
    expect(sino.organizationName).toBe('Sino Bridge Logistics');
    expect(sino.sourceFileId).not.toBeNull();
    const sold = rows.find((o) => o.priceMinor === 325_000)!;
    expect(sold.organizationName).toBe('Al Noor Trading');
    expect((await rateMemoryRepo.getImport(scope, importId))!.ratesObserved).toBe(rows.length);
    // "We will revert", the customer's acceptance and the newsletter were never sent to the extractor.
    const read = new Set(
      calls.filter((c) => c.startsWith('rates.extract_observations|')).map((c) => c.split('|')[1]),
    );
    const subject = (slug: string) => RATE_MEMORY_CASES.find((c) => c.slug === slug)!.subject;
    expect(read.has(subject('we-will-revert'))).toBe(false);
    expect(read.has(subject('customer-acceptance'))).toBe(false);
    expect(read.has(REQUEST.subject)).toBe(false);
    expect(read.has(subject('partner-xlsx-rate-sheet'))).toBe(true);
    expect(read.size).toBe(11);
  });

  it('creates nothing else: no quote, approval, task, notification, memory, organization or event', async () => {
    expect(await counts(t.id)).toEqual(before);
    // The historical quote request is classified, and that is all.
    const [req] = await rawDb(db)
      .select({ classification: schema.messages.classification, status: schema.messages.status })
      .from(schema.messages)
      .where(and(eq(schema.messages.tenantId, t.id), eq(schema.messages.subject, REQUEST.subject)));
    expect(req).toEqual({ classification: 'quote_request', status: 'processed' });
  });

  it('the coordinator refuses past mail even when called directly', async () => {
    const [m] = await rawDb(db)
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(and(eq(schema.messages.tenantId, t.id), eq(schema.messages.subject, REQUEST.subject)));
    await rawDb(db).update(schema.messages).set({ status: 'new' }).where(eq(schema.messages.id, m!.id));
    const outcome = await processMessage(
      {
        scope: forTenant(db, systemContext(t.id, newTraceId(), 'operations_coordinator')),
        ai,
        notifier,
        rules: (await import('@marsa/core/rules')).DEFAULT_RULES,
        now: clock.now(),
      },
      m!.id,
    );
    expect(outcome).toEqual({ kind: 'skipped', reason: 'history' });
    await rawDb(db).update(schema.messages).set({ status: 'processed' }).where(eq(schema.messages.id, m!.id));
    expect(await counts(t.id)).toEqual(before);
  });

  it('the same export again stores and observes nothing new', async () => {
    const n = (await rateMemoryRepo.listObservations(scope, { timeZone: 'Asia/Dubai' })).total;
    const imp = await upload(t, await exportZip());
    const q = queue();
    await q.send(HISTORY_IMPORT_JOB, { tenantId: t.id, traceId: newTraceId(), importId: imp.id });
    await q.drain();
    expect(await rateMemoryRepo.getImport(scope, imp.id)).toMatchObject({
      status: 'done',
      messagesStored: 0,
    });
    expect((await rateMemoryRepo.listObservations(scope, { timeZone: 'Asia/Dubai' })).total).toBe(n);
  });

  it('a shadow run still writes its report when the AI fails on a request (pilot readiness)', async () => {
    // The scripted AI does not answer quote.extract_request: as a Gemini outage longer than callAi's
    // retries. One request must not throw away the run: it is reported as not priced, with the reason.
    const { shadowReport } = await import('./shadow-run');
    const result = await shadowReport({ db, ai, storage, clock, log }, scope, { importId });
    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]).toMatchObject({ outcome: 'hand_to_person', marsa: null });
    expect(result.requests[0]!.note).toMatch(/AI service did not answer/);
    expect(result.pdf.byteLength).toBeGreaterThan(1_000);
  });

  it('a shadow run past its time limit stops instead of running on behind a failed job', async () => {
    // pg-boss fails the job at its expiry and aborts job.signal; the handler must stop and free the queue.
    const { shadowReport } = await import('./shadow-run');
    const expired = AbortSignal.abort();
    await expect(
      shadowReport({ db, ai, storage, clock, log }, scope, { importId, signal: expired }),
    ).rejects.toThrow(/stopped/);
  });

  it('another company sees none of it', async () => {
    const s = forTenant(db, systemContext(other.id, newTraceId(), 'pricing_officer'));
    expect((await rateMemoryRepo.listObservations(s, { timeZone: 'Asia/Dubai' })).total).toBe(0);
    expect(await rateMemoryRepo.listImports(s)).toEqual([]);
    expect(await rateMemoryRepo.getImport(s, importId)).toBeNull();
  });
});

describe('past emails wait behind live mail (pilot readiness)', () => {
  it('a history import queues its emails at a lower priority than live mail', async () => {
    // One worker reads message.received oldest first: 5,000 past emails at the same priority would hold
    // every company's live quote requests for hours.
    const fresh = await createTestTenant(db, { name: 'Priority Freight' });
    const imp = await upload(fresh, await exportZip());
    const sends: Array<{ name: string; options: Record<string, unknown> | undefined }> = [];
    const job = historyImportJob({
      db,
      ai,
      storage,
      clock,
      log,
      send: async (name, _data, options) => {
        sends.push({ name, options: options as Record<string, unknown> | undefined });
      },
    });
    await job({
      id: newTraceId(),
      data: { tenantId: fresh.id, traceId: newTraceId(), importId: imp.id },
      retryCount: 0,
    } as unknown as Job<unknown>);
    const reads = sends.filter((s) => s.name === 'message.received');
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((s) => typeof s.options?.priority === 'number' && s.options.priority < 0)).toBe(true);
  });
});

describe('an export without folders (B229)', () => {
  // A shadow run comes before the client has users here, and readpst's .mbox or a flat folder of .eml has
  // no Sent Items: the company's own domain, known from the forwarding settings, a connected mailbox's
  // verified domains or the operator's "company email domains", says which emails they sent.
  const flatExport = (domain: string) =>
    zip([
      {
        name: 'quote-sent.eml',
        bytes: buildEml({
          from: { address: `suhail@${domain}`, name: 'Suhail' },
          to: [{ address: 'buyer@customer-b229.example', name: 'Buyer' }],
          subject: `Quote DXB to Mumbai ${domain}`,
          date: new Date('2026-10-20T08:00:00Z'),
          messageId: `<sent-${domain}@${domain}>`,
          text: 'Dear Buyer, AED 9.50 per kg all-in, valid to 31 Oct.',
        }),
      },
      {
        name: 'request.eml',
        bytes: buildEml({
          from: { address: 'buyer@customer-b229.example', name: 'Buyer' },
          to: [{ address: `suhail@${domain}`, name: 'Suhail' }],
          subject: `Air DXB to Mumbai ${domain}`,
          date: new Date('2026-10-20T07:00:00Z'),
          messageId: `<req-${domain}@customer-b229.example>`,
          text: 'Please quote air DXB to Mumbai, 300 kg.',
        }),
      },
    ]);

  async function directions(tenant: TestTenant, domain: string) {
    const imp = await upload(tenant, flatExport(domain));
    const q = queue();
    await q.send(HISTORY_IMPORT_JOB, { tenantId: tenant.id, traceId: newTraceId(), importId: imp.id });
    await q.drain(['message.received', OBSERVE_JOB]);
    const rows = await rawDb(db)
      .select({ from: schema.messages.fromAddress, direction: schema.messages.direction })
      .from(schema.messages)
      .where(eq(schema.messages.tenantId, tenant.id));
    return Object.fromEntries(rows.map((r) => [r.from, r.direction]));
  }

  it('the forwarding settings’ allowed domains are the company’s own', async () => {
    const fresh = await createTestTenant(db, { name: 'Royal Test Forwarding' });
    const domain = `royal-fwd-${newTraceId().slice(0, 8).toLowerCase()}.example`;
    await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId: fresh.id,
        kind: 'forwarding',
        status: 'connected',
        displayName: 'Email forwarding',
        config: {
          address: `${domain.split('.')[0]}@usemarsa.com`,
          allowedSenderDomains: [domain],
          allowedSenderAddresses: [],
        },
      } as never);
    expect(await directions(fresh, domain)).toEqual({
      [`suhail@${domain}`]: 'outbound',
      'buyer@customer-b229.example': 'inbound',
    });
  });

  it('the operator’s company email domains are the company’s own', async () => {
    const fresh = await createTestTenant(db, { name: 'Royal Test Domains' });
    const domain = `royal-own-${newTraceId().slice(0, 8).toLowerCase()}.example`;
    const s = forTenant(db, systemContext(fresh.id, newTraceId(), 'pricing_officer'));
    await rateMemoryRepo.setCompanyDomains(s, [domain.toUpperCase(), 'gmail.com']);
    // Free mail is never a company's domain: it would make every Gmail sender "sent".
    expect(await rateMemoryRepo.companyDomains(s)).toEqual([domain]);
    expect(await directions(fresh, domain)).toEqual({
      [`suhail@${domain}`]: 'outbound',
      'buyer@customer-b229.example': 'inbound',
    });
  });
});

describe('import progress', () => {
  it('is done only once every stored email is read for prices', async () => {
    const fresh = await createTestTenant(db);
    const s = forTenant(db, systemContext(fresh.id, newTraceId(), 'pricing_officer'));
    const imp = await upload(fresh, await exportZip());
    const q = queue();
    await q.send(HISTORY_IMPORT_JOB, { tenantId: fresh.id, traceId: newTraceId(), importId: imp.id });
    const listed = async () => (await rateMemoryRepo.listImports(s)).find((i) => i.id === imp.id)!;

    // Stored and sorted, prices not read yet: the import says so, not "Done".
    await q.drain([OBSERVE_JOB]);
    const midway = await listed();
    expect(midway.status).toBe('done');
    expect(midway.pending).toBeGreaterThan(0);
    expect(importProgress(midway, clock.now())).toMatchObject({ state: 'reading_prices' });

    await q.drain();
    const finished = await listed();
    expect(finished.pending).toBe(0);
    expect(importProgress(finished, clock.now()).state).toBe('done');
  });
});

describe('mailbox backfill', () => {
  const asInbound = (subject: string, at: string, from: string): InboundEmail => ({
    externalId: `g-${subject}`,
    internetMessageId: `<${subject.replace(/\W/g, '')}@x.example>`,
    threadExternalId: null,
    from: { address: from, name: null },
    to: ['ops@kanzara-cargo.example'],
    cc: [],
    subject,
    bodyText: 'no prices here',
    bodyHtml: null,
    receivedAt: new Date(at),
    headers: {},
    attachments: [],
    raw: null,
  });
  const asked: Array<{ folder: string; cursor: string | null; before: string | null }> = [];

  it('reads the Inbox up to where the live sync starts, then Sent Items, one page per run', async () => {
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'outlook', status: 'connected', displayName: 'Outlook' })
      .returning({ id: schema.connections.id });
    const [box] = await rawDb(db)
      .insert(schema.mailboxes)
      .values({
        tenantId: t.id,
        connectionId: conn!.id,
        address: 'ops@kanzara-cargo.example',
        purpose: 'operations',
        createdAt: new Date('2026-10-20T00:00:00Z'),
      } as never)
      .returning({ id: schema.mailboxes.id });
    reader = {
      adapter: 'test',
      listNewMessages: async () => ({ ok: true, value: { messages: [], nextCursor: '', more: false } }),
      getAttachment: async () => ({
        ok: false,
        error: { kind: 'rejected', message: 'none', retryable: false },
      }),
      listHistory: async (folder, cursor, options) => {
        asked.push({ folder, cursor, before: options.before?.toISOString() ?? null });
        if (folder === 'inbox' && cursor === null)
          return {
            ok: true,
            value: {
              messages: [asInbound('Inbox one', '2026-09-01T06:00:00Z', 'a@cust.example')],
              nextCursor: 'p2',
              more: true,
            },
          };
        if (folder === 'inbox')
          return {
            ok: true,
            value: {
              messages: [asInbound('Inbox two', '2026-09-02T06:00:00Z', 'b@cust.example')],
              nextCursor: '',
              more: false,
            },
          };
        return {
          ok: true,
          value: {
            messages: [asInbound('Sent one', '2026-09-03T06:00:00Z', 'ops@kanzara-cargo.example')],
            nextCursor: '',
            more: false,
          },
        };
      },
    };
    const imp = await rateMemoryRepo.createImport(scope, {
      source: 'outlook',
      connectionId: conn!.id,
      mailboxId: box!.id,
      days: 90,
      now: clock.now(),
    });
    const q = queue();
    await q.send(BACKFILL_JOB, { tenantId: t.id, traceId: newTraceId(), importId: imp.id });
    await q.drain();
    expect(asked).toEqual([
      { folder: 'inbox', cursor: null, before: '2026-10-13T00:00:00.000Z' },
      { folder: 'inbox', cursor: 'p2', before: '2026-10-13T00:00:00.000Z' },
      { folder: 'sent', cursor: null, before: null },
    ]);
    const done = await rateMemoryRepo.getImport(scope, imp.id);
    expect(done).toMatchObject({
      status: 'done',
      messagesRead: 3,
      messagesStored: 3,
      cursor: { done: ['inbox', 'sent'] },
    });
    const rows = await rawDb(db)
      .select({
        subject: schema.messages.subject,
        source: schema.messages.source,
        direction: schema.messages.direction,
      })
      .from(schema.messages)
      .where(eq(schema.messages.importId, imp.id));
    expect(rows.sort((a, b) => a.subject!.localeCompare(b.subject!))).toEqual([
      { subject: 'Inbox one', source: 'history', direction: 'inbound' },
      { subject: 'Inbox two', source: 'history', direction: 'inbound' },
      { subject: 'Sent one', source: 'history', direction: 'outbound' },
    ]);
  });
});
