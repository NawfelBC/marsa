import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  advisoriesRepo,
  approvalsRepo,
  filesRepo,
  forTenant,
  inboxRepo,
  organizationsRepo,
  quotesRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { advisoryImpact, draftAdvisoryActions, readAdvisory, type AdvisoryDeps } from './advisories';

// Disruption Watch end to end (M16, B264) on a company of its own with recorded Gemini answers: a carrier
// advisory pasted as text is read into items with their source lines, matched by code against a sent
// quote and a shipment on that carrier, then a notice to the customer and a revised quote with the
// surcharge at cost are drafted once, for approval. Set MARSA_RECORD=1 (with GEMINI_API_KEY) to record.

const RECORD = process.env.MARSA_RECORD === '1';
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
const now = new Date('2026-10-27T04:55:00Z');
const notifier: Notifier = {
  notify: async () => ({ ok: true, value: { delivered: [] } }),
} as unknown as Notifier;
const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: RECORD ? 'fake' : 'gemini',
      GEMINI_API_KEY: RECORD ? process.env.GEMINI_API_KEY : 'unused-offline',
      AI_MODEL_FAST: process.env.AI_MODEL_FAST,
      AI_MODEL_SMART: process.env.AI_MODEL_SMART,
      AI_OFFLINE_MODE: !RECORD,
      AI_FAKE_MODE: RECORD ? 'record' : 'replay',
      GEMINI_INLINE_MAX_BYTES: 20_000_000,
    },
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`), recordOnlyMissing: true },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};
const rules: Rules = {
  ...DEFAULT_RULES,
  invoices: {
    ...DEFAULT_RULES.invoices,
    fx: { base: 'AED', rates: { USD: 3.6725 }, updatedAt: '2026-10-01' },
  },
};

const ADVISORY = [
  'Subject: Customer Advisory – Emergency Operations Surcharge (EOS), Arabian Gulf',
  '',
  'Dear valued customer,',
  '',
  'Due to continued disruption to vessel operations in the region, Meridian Container Line will apply an Emergency Operations Surcharge (EOS) on all cargo to and from UAE ports, effective 1 November 2026.',
  '',
  'EOS: USD 150 per 20ft and USD 300 per 40ft container.',
  'A peak season surcharge will also apply; the amount will follow in a separate notice.',
  '',
  'Meridian Container Line, Customer Service',
].join('\n');

let t: TestTenant;
let scope: TenantDb;
let quoteId: string;
let customerId: string;

const deps = (): AdvisoryDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules,
  now,
  timeZone: 'Asia/Dubai',
  storage: new FakeStorage(),
});

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Arwa Logistics' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'shipment_controller'));
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  const [box] = await rawDb(db)
    .insert(schema.mailboxes)
    .values({ tenantId: t.id, connectionId: conn!.id, address: 'quotes@arwa.example', purpose: 'quotes' })
    .returning({ id: schema.mailboxes.id });
  const carrier = await organizationsRepo.createOrganization(scope, {
    name: 'Meridian Container Line',
    kind: 'carrier',
  });
  customerId = (
    await organizationsRepo.createOrganization(scope, {
      name: 'Crescent Auto Parts',
      kind: 'customer',
      emails: ['ops@crescentauto.example'],
    })
  ).id;
  const request = await inboxRepo.storeInbound(scope, {
    connectionId: conn!.id,
    mailboxId: box!.id,
    channel: 'email',
    externalId: newTraceId(),
    internetMessageId: null,
    threadExternalId: null,
    fromAddress: 'ops@crescentauto.example',
    fromName: 'Omar Haddad',
    to: ['quotes@arwa.example'],
    cc: [],
    subject: 'Rates Jebel Ali to Nhava Sheva, 2 x 20',
    bodyText: 'Please quote 2 x 20ft Jebel Ali to Nhava Sheva, ready next week.',
    bodyHtmlSanitized: null,
    receivedAt: now,
    headers: {},
    rawStorageKey: null,
  });
  const [q] = await rawDb(db)
    .insert(schema.quotes)
    .values({
      tenantId: t.id,
      number: 'Q-1185',
      status: 'sent',
      currency: 'AED',
      customerId,
      requestMessageId: request.id,
      mode: 'sea_fcl',
      direction: 'export',
      originCode: 'AEJEA',
      originName: 'Jebel Ali',
      destinationCode: 'INNSA',
      destinationName: 'Nhava Sheva',
      validUntil: '2026-11-10',
      cargo: { containers: [{ type: '20GP', count: 2 }] },
      options: [
        {
          id: 'A',
          label: 'Option A',
          routing: 'direct',
          transitDays: 6,
          carrier: 'Meridian Container Line',
          currency: 'AED',
          costMinor: 893_947,
          totalMinor: 1_019_100,
          marginMinor: 125_153,
          markupPercent: 14,
          lines: [
            {
              code: 'FRT',
              label: 'Ocean freight and local charges',
              basis: '2 × 20GP',
              costMinor: 893_947,
              sellMinor: 1_019_100,
              vatCategory: 'zero',
            },
          ],
          rateRefs: [],
          rateValidTo: '2026-11-10',
          pivot: false,
          recommended: true,
        },
      ],
    })
    .returning({ id: schema.quotes.id });
  quoteId = q!.id;
  await rawDb(db)
    .insert(schema.shipments)
    .values({
      tenantId: t.id,
      ref: 'KCS-10231',
      mode: 'sea_fcl',
      direction: 'export',
      stage: 'booked',
      customerId,
      carrierId: carrier.id,
      originCode: 'AEJEA',
      destinationCode: 'INNSA',
      etd: new Date('2026-11-04T10:00:00Z'),
      eta: new Date('2026-11-10T10:00:00Z'),
      containers: [{ number: 'MRDU1234565', type: '40HC' }],
    } as never);
  await rawDb(db)
    .insert(schema.marginRules)
    .values({ tenantId: t.id, scope: 'default', markupValue: 14, floorPercent: 10 });
});

describe('Disruption Watch (M16)', () => {
  it('reads a pasted advisory, matches it, and drafts a notice and a revised quote once', async () => {
    const created = await advisoriesRepo.createAdvisory(scope, {
      source: 'pasted',
      pastedText: ADVISORY,
      requestKey: newTraceId(),
      now,
    });
    const read = await readAdvisory(deps(), { advisoryId: created.id });
    expect(read).toMatchObject({
      kind: 'read',
      headline: 'Meridian Container Line update: 1 open quote, 1 shipment affected',
      impacts: 2,
    });
    const row = await advisoriesRepo.getAdvisory(scope, created.id);
    type Item = {
      change: string;
      amountMinor: number | null;
      basis: string;
      ports: string[];
      source: string;
    };
    const items = row!.items as unknown as Item[];
    // The amounts are the advisory's own, each with its line; the unpriced one is "amount not stated".
    expect(items.filter((i) => i.amountMinor !== null).map((i) => [i.amountMinor, i.basis])).toEqual([
      [15_000, 'per_20'],
      [30_000, 'per_40'],
    ]);
    expect(items.some((i) => i.change === 'surcharge' && i.amountMinor === null)).toBe(true);
    expect(items.every((i) => i.ports.includes('AE') || i.ports.length === 0)).toBe(true);
    expect(row!.carrierOrgId).not.toBeNull();

    const impact = await advisoryImpact(deps(), created.id);
    const quote = impact!.impacts.find((i) => i.subjectType === 'quote')!;
    // 2 × USD 150 = AED 1,101.75; the unpriced surcharge leaves the total unknown.
    expect(quote.impactMinor).toBeNull();
    expect(quote.reasons[0]).toBe("Emergency Operations Surcharge (EOS) USD 150 per 20' from 1 Nov");

    const drafted = await draftAdvisoryActions(deps(), { advisoryId: created.id });
    expect(drafted).toEqual({ kind: 'drafted', notices: 1, revisions: 1 });
    expect(await draftAdvisoryActions(deps(), { advisoryId: created.id })).toEqual({ kind: 'already' });

    const notice = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, t.id), eq(schema.approvals.subjectType, 'advisory')));
    expect(notice).toHaveLength(1);
    const message = (notice[0]!.payload as { message: { to: Array<{ email: string }>; body: string } })
      .message;
    expect(message.to[0]!.email).toBe('ops@crescentauto.example');
    expect(message.body).toContain('Our quote Q-1185');
    expect(message.body).toContain('Shipment KCS-10231');
    expect(message.body).toContain('A revised quote follows separately.');

    const child = await rawDb(db)
      .select()
      .from(schema.quotes)
      .where(and(eq(schema.quotes.tenantId, t.id), eq(schema.quotes.parentQuoteId, quoteId)));
    expect(child).toHaveLength(1);
    const option = (
      child[0]!.options as unknown as Array<{
        totalMinor: number;
        marginMinor: number;
        lines: Array<{ code: string; costMinor: number; sellMinor: number }>;
      }>
    )[0]!;
    // The surcharge at cost: the total grows by AED 1,101.75, the margin stays.
    expect(option.totalMinor).toBe(1_019_100 + 110_175);
    expect(option.marginMinor).toBe(125_153);
    expect(option.lines.at(-1)).toMatchObject({ code: 'SUR', costMinor: 110_175, sellMinor: 110_175 });
    expect(child[0]!.status).toBe('pending_approval');
    const pending = await approvalsRepo.pendingForSubject(scope, {
      subjectType: 'quote',
      subjectId: child[0]!.id,
      kind: 'send_quote',
    });
    expect(pending).not.toBeNull();
    // The parent is unchanged, and points to its revision and the approval waiting on it.
    expect((await quotesRepo.getQuoteDetail(scope, quoteId))!.status).toBe('sent');
    const revisions = await quotesRepo.latestRevisionsOf(scope, [quoteId]);
    expect(revisions.get(quoteId)).toMatchObject({
      id: child[0]!.id,
      number: child[0]!.number,
      status: 'pending_approval',
      approvalId: pending!.id,
    });
    expect((await quotesRepo.latestRevisionsOf(scope, [])).size).toBe(0);
  });

  it('the button and the automatic run at once: one drafts, the other finds it claimed', async () => {
    const created = await advisoriesRepo.createAdvisory(scope, {
      source: 'pasted',
      pastedText: ADVISORY,
      requestKey: newTraceId(),
      now,
    });
    await readAdvisory(deps(), { advisoryId: created.id });
    const both = await Promise.all([
      draftAdvisoryActions(deps(), { advisoryId: created.id }),
      draftAdvisoryActions(deps(), { advisoryId: created.id }),
    ]);
    expect(both.map((o) => o.kind).sort()).toEqual(['already', 'drafted']);
    // Q-1185's revision from the first advisory is still open: no second one, and the notice says none.
    const drafted = both.find((o) => o.kind === 'drafted')!;
    expect(drafted).toMatchObject({ revisions: 0, notices: 1 });
  });

  it('a sent quote without a validity date gets its revised quote too (valid the usual days from today)', async () => {
    // Sent without a validity, and no rate validity on its option either (as today's demo quotes).
    const [parent] = await rawDb(db).select().from(schema.quotes).where(eq(schema.quotes.id, quoteId));
    const options = (parent!.options as unknown as Array<Record<string, unknown>>).map(
      ({ rateValidTo: _r, ...o }) => o,
    );
    await rawDb(db)
      .update(schema.quotes)
      .set({ validUntil: null, options } as never)
      .where(eq(schema.quotes.id, quoteId));
    // The first revision was turned down: the quote itself is still the customer's offer.
    await rawDb(db)
      .update(schema.quotes)
      .set({ status: 'lost' })
      .where(and(eq(schema.quotes.tenantId, t.id), eq(schema.quotes.parentQuoteId, quoteId)));
    const created = await advisoriesRepo.createAdvisory(scope, {
      source: 'pasted',
      pastedText: ADVISORY.replace(
        'USD 150 per 20ft and USD 300 per 40ft',
        'USD 175 per 20ft and USD 350 per 40ft',
      ),
      requestKey: newTraceId(),
      now,
    });
    expect(await readAdvisory(deps(), { advisoryId: created.id })).toMatchObject({ kind: 'read' });
    expect(await draftAdvisoryActions(deps(), { advisoryId: created.id })).toMatchObject({
      kind: 'drafted',
      revisions: 1,
    });
    const children = await rawDb(db)
      .select()
      .from(schema.quotes)
      .where(
        and(
          eq(schema.quotes.tenantId, t.id),
          eq(schema.quotes.parentQuoteId, quoteId),
          eq(schema.quotes.status, 'pending_approval'),
        ),
      );
    expect(children).toHaveLength(1);
    expect(children[0]!.validUntil).toBe('2026-11-03');
  });

  it('a newsletter is not an advisory', async () => {
    const created = await advisoriesRepo.createAdvisory(scope, {
      source: 'pasted',
      pastedText:
        'Meridian Container Line newsletter: meet our team at the Breakbulk Middle East exhibition in Dubai next month. Visit stand 4C for coffee.',
      requestKey: newTraceId(),
      now,
    });
    expect(await readAdvisory(deps(), { advisoryId: created.id })).toEqual({ kind: 'not_advisory' });
  });

  // A real carrier's public advisory PDF, read live (M16 gate): not committed (it is the carrier's), run
  // with ADVISORY_PDF=/path/to.pdf MARSA_RECORD=1 and a GEMINI_API_KEY.
  it.skipIf(!process.env.ADVISORY_PDF || !RECORD)('a real public advisory PDF, read live', async () => {
    const { readFileSync } = await import('node:fs');
    const bytes = new Uint8Array(readFileSync(process.env.ADVISORY_PDF!));
    const storage = new FakeStorage();
    const key = `tests/${newTraceId()}/advisory.pdf`;
    await storage.put(key, bytes, 'application/pdf');
    const fileId = await filesRepo.createUpload(scope, {
      storageKey: key,
      filename: 'advisory.pdf',
      mimeType: 'application/pdf',
      sizeBytes: bytes.byteLength,
      sha256: newTraceId(),
    });
    const created = await advisoriesRepo.createAdvisory(scope, {
      source: 'upload',
      fileId,
      requestKey: newTraceId(),
      now,
    });
    const read = await readAdvisory({ ...deps(), storage }, { advisoryId: created.id });
    const row = await advisoriesRepo.getAdvisory(scope, created.id);
    expect(read.kind).toBe('read');
    expect(row!.carrierName).not.toBeNull();
    const items = row!.items as unknown as Array<{
      change: string;
      amountMinor: number | null;
      source: string | null;
    }>;
    expect(items.some((i) => i.change === 'surcharge' && i.amountMinor !== null)).toBe(true);
    // Every amount kept is in the PDF's own words.
    expect(items.every((i) => i.amountMinor === null || (i.source ?? '').length > 0)).toBe(true);
  });
});
