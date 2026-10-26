import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { newTraceId } from '@marsa/core/trace';
import { forTenant, memoryRepo, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, testDb, type TestTenant } from '@marsa/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { proposeRules } from './propose';

// What the crew learns (02 §4.1, D20): 3 of the last 4 similar edits make a rule proposal that stays
// inactive until a person confirms it; a pattern about prices is never proposed; a dismissed or
// answered group stays quiet for 30 days. Recorded Gemini answers; MARSA_RECORD=1 records.

const RECORD = process.env.MARSA_RECORD === '1';
vi.setConfig({ testTimeout: RECORD ? 300_000 : 30_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-28T22:00:00Z'); // 02:00 Dubai, 29 Oct
const DAY = 86_400_000;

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
let alMajid: string;
let bluewave: string;

const reply = (greeting: string, total: number) => ({
  message: {
    channel: 'email',
    subject: 'Your quote',
    body: `${greeting}\n\nPlease find our offer for your shipment. The total is shown in the attached quote.\n\nBest regards,\nFaisal Rahman`,
  },
  options: [{ label: 'Option A', totalMinor: total }],
});

async function correction(org: string, before: unknown, after: unknown, daysAgo: number) {
  await rawDb(db)
    .insert(schema.memoryItems)
    .values({
      tenantId: t.id,
      crewRoleKey: 'pricing_officer',
      promptKey: 'quote.draft_reply',
      kind: 'example',
      title: 'Edited before sending',
      before,
      after,
      scope: { organizationId: org },
      createdAt: new Date(now.getTime() - daysAgo * DAY),
    });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Kanzara Cargo Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId()));
  const orgs = await rawDb(db)
    .insert(schema.organizations)
    .values([
      { tenantId: t.id, name: 'Al Majid Trading LLC', nameNormalized: 'al majid trading', kind: 'customer' },
      { tenantId: t.id, name: 'Bluewave Textiles', nameNormalized: 'bluewave textiles', kind: 'customer' },
    ])
    .returning({ id: schema.organizations.id });
  alMajid = orgs[0]!.id;
  bluewave = orgs[1]!.id;
  // Al Majid: every reply's greeting changed to "Dear Mr. Hassan" (3 of the last 4).
  await correction(alMajid, reply('Dear Hassan,', 581_600), reply('Dear Mr. Hassan,', 581_600), 9);
  await correction(alMajid, reply('Hi Hassan,', 412_000), reply('Dear Mr. Hassan,', 412_000), 6);
  await correction(alMajid, reply('Hello Hassan,', 230_000), reply('Dear Mr. Hassan,', 230_000), 3);
  // Bluewave: every total lowered by hand: a price pattern is never a rule.
  await correction(bluewave, reply('Dear Priya,', 500_000), reply('Dear Priya,', 480_000), 8);
  await correction(bluewave, reply('Dear Priya,', 300_000), reply('Dear Priya,', 285_000), 5);
  await correction(bluewave, reply('Dear Priya,', 200_000), reply('Dear Priya,', 190_000), 2);
});

describe('rule proposals (02 §4.1, D20)', () => {
  it('proposes a wording rule for the pattern, never a price rule; the rule waits inactive', async () => {
    expect(await proposeRules({ scope, ai: runtime, now })).toEqual({ proposed: 1, noRule: 1 });
    const [rule] = await memoryRepo.proposals(scope);
    expect(rule).toMatchObject({ crewRoleKey: 'pricing_officer', promptKey: 'quote.draft_reply' });
    expect(rule!.instruction).toMatch(/Mr\.? Hassan/);
    expect(rule!.scope).toEqual({ organizationId: alMajid });
    const memory = await memoryRepo.memoryForPrompt(scope, {
      promptKey: 'quote.draft_reply',
      crewRoleKey: 'pricing_officer',
      scope: { organizationId: alMajid },
      maxRules: 10,
      maxExamples: 0,
    });
    expect(memory.rules).toEqual([]);
    // The next night: nothing new (a rule waits for one group, the other found no rule).
    expect(await proposeRules({ scope, ai: runtime, now: new Date(now.getTime() + DAY) })).toEqual({
      proposed: 0,
      noRule: 0,
    });
  });

  it('confirmed, the rule is used in prompts; dismissed, the pattern comes back after 30 days', async () => {
    const [rule] = await memoryRepo.proposals(scope);
    const user = t.owner.id;
    expect(
      await memoryRepo.confirmProposal(scope, {
        id: rule!.id,
        userId: user,
        instruction: 'Address Al Majid Trading as "Dear Mr. Hassan".',
        now,
      }),
    ).toBe(true);
    expect(
      await memoryRepo.confirmProposal(scope, { id: rule!.id, userId: user, instruction: 'x', now }),
    ).toBe(false);
    const memory = await memoryRepo.memoryForPrompt(scope, {
      promptKey: 'quote.draft_reply',
      crewRoleKey: 'pricing_officer',
      scope: { organizationId: alMajid },
      maxRules: 10,
      maxExamples: 0,
    });
    expect(memory.rules.map((r) => r.instruction)).toEqual([
      'Address Al Majid Trading as "Dear Mr. Hassan".',
    ]);

    // A dismissed proposal: quiet now, proposed again once 30 days have passed.
    const [dismissible] = await rawDb(db)
      .insert(schema.memoryItems)
      .values({
        tenantId: t.id,
        crewRoleKey: 'sales_coordinator',
        promptKey: 'followup.draft',
        kind: 'rule',
        title: 'Shorter follow-ups',
        instruction: 'Keep follow-ups under three sentences.',
        active: false,
        createdAt: now,
      })
      .returning({ id: schema.memoryItems.id });
    expect(await memoryRepo.dismissProposal(scope, { id: dismissible!.id, now })).toBe(true);
    const quiet = await memoryRepo.quietGroups(scope, now);
    expect(quiet.has('sales_coordinator|followup.draft|')).toBe(true);
    expect(
      (await memoryRepo.quietGroups(scope, new Date(now.getTime() + 31 * DAY))).has(
        'sales_coordinator|followup.draft|',
      ),
    ).toBe(false);
  });
});
