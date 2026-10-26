import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import {
  approvalsRepo,
  briefsRepo,
  forTenant,
  organizationsRepo,
  systemContext,
  type TenantDb,
} from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import type { InternalMessage, Notifier } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { handleOwnerReply, type OwnerReplyDeps } from './owner-reply';

// The M8 gate, second half (11-milestones M8, D6): the owner's "approve the Al Majid quote" approves Q-1194
// only after "Reply YES" is answered within 10 minutes, and only within the owner's limit. Recorded
// answers for brief.parse_owner_reply; set MARSA_RECORD=1 (with GEMINI_API_KEY) to record new ones.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());

let now = new Date('2026-10-27T03:41:00Z'); // 07:41 Dubai
const replies: string[] = [];
const notifier: Notifier = {
  notify: async (m: InternalMessage) => {
    replies.push(m.whatsapp?.text ?? '');
    return { emailed: [], notified: [] };
  },
};
const executed: string[] = [];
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
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let almajid: string;
let quoteId: string;
const deps = (): OwnerReplyDeps => ({
  scope,
  ai: runtime,
  notifier,
  rules: DEFAULT_RULES,
  now,
  timeZone: 'Asia/Dubai',
  execute: async (id) => {
    executed.push(id);
  },
});
const reply = (text: string) => handleOwnerReply(deps(), { userId: t.owner.id, text });

/** Q-1194 for Al Majid Trading, AED 5,816, waiting for approval; listed first in today's brief. */
async function quoteApproval(amountMinor = 581_600): Promise<string> {
  // Each case starts without a question waiting (a late "YES" may have asked one again).
  await briefsRepo.clearConfirmation(scope, t.owner.id);
  const { id } = await approvalsRepo.createApproval(
    scope,
    {
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Quote ready: Air DXB → FRA',
      summary: 'Al Majid Trading · best AED 5,816',
      payload: {
        quoteId,
        message: {
          channel: 'email',
          to: [{ email: 'hassan@almajid.example', name: 'Hassan Al Majid' }],
          subject: 'Quote Q-1194',
          body: 'Dear Mr. Hassan',
        },
      },
      amountMinor,
      currency: 'AED',
      idempotencyKey: newTraceId(),
    },
    { rules: DEFAULT_RULES, now },
  );
  await briefsRepo.saveBrief(scope, {
    forDate: '2026-10-27',
    periodStart: new Date('2026-10-26T20:00:00Z'),
    periodEnd: new Date('2026-10-27T03:30:00Z'),
    recipientUserId: t.owner.id,
    content: { decisions: [{ index: 1, approvalId: id, title: 'Al Majid quote, AED 5,816' }] },
    textRendered: 'Good morning, Mr. Khalid',
    aiCallId: null,
    replace: true,
  });
  return id;
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Bahar Freight Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'chief_of_staff'));
  await rawDb(db)
    .update(schema.users)
    .set({ salutation: 'Mr. Khalid', whatsappPhone: '+971501112233' })
    .where(eq(schema.users.id, t.owner.id));
  almajid = (
    await organizationsRepo.createOrganization(scope, { name: 'Al Majid Trading', kind: 'customer' })
  ).id;
  const [q] = await rawDb(db)
    .insert(schema.quotes)
    .values({ tenantId: t.id, number: 'Q-1194', customerId: almajid, status: 'pending_approval' })
    .returning({ id: schema.quotes.id });
  quoteId = q!.id;
});

describe('the owner approves from WhatsApp (D6)', () => {
  it('"Approve the Al Majid quote" asks for YES first; YES within 10 minutes approves it via WhatsApp', async () => {
    const id = await quoteApproval();
    const asked = await reply('Approve the Al Majid quote');
    expect(asked).toMatchObject({
      kind: 'asked_confirmation',
      approvalId: id,
      reply: 'Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.',
    });
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
    now = new Date('2026-10-27T03:42:00Z');
    const done = await reply('YES');
    expect(done).toMatchObject({ kind: 'approved', approvalId: id });
    expect(await approvalsRepo.getApproval(scope, id)).toMatchObject({
      status: 'approved',
      decidedBy: t.owner.id,
      decisionNote: 'via WhatsApp',
    });
    expect(executed).toEqual([id]);
  });

  it('a YES after 10 minutes approves nothing', async () => {
    const id = await quoteApproval();
    await reply('Approve the Al Majid quote');
    now = new Date(now.getTime() + 11 * 60_000);
    const late = await reply('YES');
    expect(late.kind).not.toBe('approved');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
  });

  it('anything but YES cancels the confirmation', async () => {
    const id = await quoteApproval();
    await reply('Approve the Al Majid quote');
    expect((await reply('wait, not yet')).kind).toBe('cancelled');
    expect((await reply('YES')).kind).not.toBe('approved');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
  });

  it('above the owner’s limit it is refused, never asked', async () => {
    await rawDb(db)
      .update(schema.users)
      .set({ approvalLimitMinor: 500_000 })
      .where(eq(schema.users.id, t.owner.id));
    const id = await quoteApproval(581_600);
    const r = await reply('Approve the Al Majid quote');
    expect(r.kind).toBe('refused');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
    await rawDb(db)
      .update(schema.users)
      .set({ approvalLimitMinor: null })
      .where(eq(schema.users.id, t.owner.id));
  });

  it('a plain YES needs no AI: it approves even when the AI is down', async () => {
    const id = await quoteApproval();
    await briefsRepo.setConfirmation(scope, {
      userId: t.owner.id,
      approvalId: id,
      question: 'Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.',
      expiresAt: new Date(now.getTime() + 5 * 60_000),
    });
    const down = { ...deps(), ai: { ...runtime, providers: undefined as never } };
    expect(await handleOwnerReply(down, { userId: t.owner.id, text: 'Yes.' })).toMatchObject({
      kind: 'approved',
    });
    expect(await briefsRepo.pendingConfirmation(scope, t.owner.id, now)).toBeNull();
  });

  it('a failed check is never approved from WhatsApp: it needs a look in Marsa', async () => {
    const id = await quoteApproval();
    const [check] = await rawDb(db)
      .insert(schema.checks)
      .values({
        tenantId: t.id,
        kind: 'quote_rules',
        subjectType: 'quote',
        subjectId: quoteId,
        result: 'fail',
        severity: 'crit',
        message: 'Rates end before the ready date',
        details: {},
      })
      .returning({ id: schema.checks.id });
    const r = await reply('Approve the Al Majid quote');
    expect(r).toMatchObject({ kind: 'refused' });
    expect(r.reply).toContain('Rates end before the ready date');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
    await rawDb(db).delete(schema.checks).where(eq(schema.checks.id, check!.id));
  });

  it('an amount in a currency without an exchange rate is decided in Marsa', async () => {
    const id = await quoteApproval();
    await rawDb(db)
      .update(schema.approvals)
      .set({ currency: 'EUR', amountMinor: 450_000 })
      .where(eq(schema.approvals.id, id));
    const r = await reply('Approve the Al Majid quote');
    expect(r).toMatchObject({ kind: 'refused' });
    expect(r.reply).toContain('no exchange rate for EUR');
  });

  it('only the brief’s recipients approve on WhatsApp', async () => {
    const id = await quoteApproval();
    const someoneElse = {
      ...DEFAULT_RULES,
      brief: { ...DEFAULT_RULES.brief, recipients: [crypto.randomUUID()] },
    };
    const r = await handleOwnerReply(
      { ...deps(), rules: someoneElse },
      { userId: t.owner.id, text: 'Approve the Al Majid quote' },
    );
    expect(r.kind).toBe('refused');
    expect(r.reply).toContain('brief’s recipients');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('pending');
  });

  it('in draft-only mode a YES approves, sends nothing and says so', async () => {
    const id = await quoteApproval();
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'draft_only' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { enabled: true, mode: 'draft_only' },
      });
    await briefsRepo.setConfirmation(scope, {
      userId: t.owner.id,
      approvalId: id,
      question: 'Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading.',
      expiresAt: new Date(now.getTime() + 5 * 60_000),
    });
    const r = await reply('YES');
    expect(r.reply).toContain('nothing was sent');
    expect((await approvalsRepo.getApproval(scope, id))?.status).toBe('copied');
    await rawDb(db)
      .delete(schema.tenantCrew)
      .where(and(eq(schema.tenantCrew.tenantId, t.id), eq(schema.tenantCrew.roleKey, 'pricing_officer')));
  });
});

describe('an approval that could mean several items (09 §3.3 scenario 5 after scenario 1)', () => {
  it('"Approve the Al Majid quote" with two Al Majid quotes waiting asks which one', async () => {
    const other = await createTestTenant(db, { name: 'Bahar Two Quotes' });
    const otherScope = forTenant(db, systemContext(other.id, newTraceId(), 'chief_of_staff'));
    const customer = (
      await organizationsRepo.createOrganization(otherScope, { name: 'Al Majid Trading', kind: 'customer' })
    ).id;
    for (const [number, best] of [
      ['Q-1194', '5,816'],
      ['Q-1195', '3,120'],
    ] as const) {
      const [q] = await rawDb(db)
        .insert(schema.quotes)
        .values({ tenantId: other.id, number, customerId: customer, status: 'pending_approval' })
        .returning({ id: schema.quotes.id });
      await approvalsRepo.createApproval(
        otherScope,
        {
          crewRoleKey: 'pricing_officer',
          kind: 'send_quote',
          title: 'Quote ready: Air DXB → FRA',
          summary: `Al Majid Trading · best AED ${best}`,
          payload: {
            quoteId: q!.id,
            message: {
              channel: 'email',
              to: [{ email: 'hassan@almajid.example', name: 'Hassan Al Majid' }],
              subject: `Quote ${number}`,
              body: 'Dear Mr. Hassan',
            },
          },
          amountMinor: Number(best.replace(',', '')) * 100,
          currency: 'AED',
          idempotencyKey: newTraceId(),
        },
        { rules: DEFAULT_RULES, now },
      );
    }
    const r = await handleOwnerReply(
      { ...deps(), scope: otherScope },
      { userId: other.owner.id, text: 'Approve the Al Majid quote' },
    );
    expect(r.kind).toBe('clarify');
    expect(r.reply).toContain('Which one?');
    expect(r.reply).toContain('AED 5,816');
    expect(r.reply).toContain('AED 3,120');
  });
});
