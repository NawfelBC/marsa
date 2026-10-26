import { newTraceId } from '@marsa/core/trace';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb } from '../test/factories';
import { retentionRepo } from './repos';
import { asSystem, unwrap } from './scope';
import { aiCalls, connections, messages, tenants } from './schema';

// Retention (06 §15, 07 §3.2): old AI inputs cleared on each tenant's setting, pinned rows kept, raw
// emails past their days found and forgotten.

const db = testDb();
afterAll(() => db.close());
const DAY = 86_400_000;
const now = new Date('2026-10-27T05:46:00Z');

describe('retention purge', () => {
  it("clears AI inputs past the tenant's days (never longer than the server's), keeping pinned rows and metadata", async () => {
    const t = await createTestTenant(db, { name: 'Retention Co' });
    await unwrap(db)
      .update(tenants)
      .set({ settings: { dataRetention: { aiCallInputsDays: 30 } } })
      .where(eq(tenants.id, t.id));
    const call = (daysAgo: number, pinned = false) => ({
      tenantId: t.id,
      promptKey: 'message.classify',
      promptVersion: 1,
      provider: 'fake',
      model: 'm',
      tier: 'fast' as const,
      input: { text: 'the email' },
      outputRaw: '{}',
      tokensIn: 10,
      traceId: newTraceId(),
      pinned,
      createdAt: new Date(now.getTime() - daysAgo * DAY),
    });
    const rows = await unwrap(db)
      .insert(aiCalls)
      .values([call(10), call(40), call(40, true)])
      .returning({ id: aiCalls.id });
    await retentionRepo.purgeAiCallInputs(asSystem(db), { now, maxDays: 90 });
    const after = await unwrap(db)
      .select({
        id: aiCalls.id,
        input: aiCalls.input,
        outputRaw: aiCalls.outputRaw,
        tokensIn: aiCalls.tokensIn,
      })
      .from(aiCalls)
      .where(
        inArray(
          aiCalls.id,
          rows.map((r) => r.id),
        ),
      );
    const byId = new Map(after.map((r) => [r.id, r]));
    expect(byId.get(rows[0]!.id)!.input).not.toBeNull();
    expect(byId.get(rows[1]!.id)).toMatchObject({ input: null, outputRaw: null, tokensIn: 10 });
    expect(byId.get(rows[2]!.id)!.input).not.toBeNull();
  });

  it('finds raw emails past rawEmailDays and forgets their file', async () => {
    const t = await createTestTenant(db, { name: 'Raw Mail Co' });
    await unwrap(db)
      .update(tenants)
      .set({ settings: { dataRetention: { rawEmailDays: 30 } } })
      .where(eq(tenants.id, t.id));
    const [c] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: connections.id });
    const [old] = await unwrap(db)
      .insert(messages)
      .values({
        tenantId: t.id,
        connectionId: c!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: newTraceId(),
        rawStorageKey: `${t.id}/raw/old.eml`,
        createdAt: new Date(now.getTime() - 40 * DAY),
      })
      .returning({ id: messages.id });
    await unwrap(db)
      .insert(messages)
      .values({
        tenantId: t.id,
        connectionId: c!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: newTraceId(),
        rawStorageKey: `${t.id}/raw/new.eml`,
        createdAt: new Date(now.getTime() - 5 * DAY),
      });
    const found = (await retentionRepo.expiredRawEmails(asSystem(db), { now, limit: 500 })).filter(
      (m) => m.tenantId === t.id,
    );
    expect(found.map((m) => m.rawStorageKey)).toEqual([`${t.id}/raw/old.eml`]);
    await retentionRepo.forgetRawEmails(asSystem(db), [old!.id]);
    const [row] = await unwrap(db)
      .select({ k: messages.rawStorageKey })
      .from(messages)
      .where(eq(messages.id, old!.id));
    expect(row!.k).toBeNull();
  });
});
