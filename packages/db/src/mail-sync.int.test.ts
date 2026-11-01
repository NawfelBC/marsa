import { newTraceId } from '@marsa/core/trace';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb } from '../test/factories';
import { mailSyncRepo as repo } from './repos';
import { asSystem, unwrap } from './scope';
import { connections, messages, tenantCrew } from './schema';

// Microsoft 365 connections (B52): one tenant per directory, mailboxes on its verified domains only,
// and recovery of messages left `new`.

const db = testDb();
afterAll(() => db.close());

describe('connectMicrosoft and addMailbox', () => {
  it('a directory belongs to one tenant; reconnecting the same tenant heals it', async () => {
    const a = await createTestTenant(db);
    const b = await createTestTenant(db);
    const directoryId = `dir-${newTraceId()}`;
    const input = { directoryId, displayName: 'Microsoft 365', verifiedDomains: ['KCS.ae'], at: new Date() };
    const first = await repo.connectMicrosoft(a.scope, input);
    expect(first.ok).toBe(true);
    expect(await repo.connectMicrosoft(b.scope, input)).toEqual({ ok: false, reason: 'taken' });
    await unwrap(db).update(connections).set({ status: 'error' }).where(eq(connections.tenantId, a.id));
    expect(await repo.connectMicrosoft(a.scope, input)).toEqual(first);
    const [conn] = await unwrap(db).select().from(connections).where(eq(connections.tenantId, a.id));
    expect(conn).toMatchObject({ status: 'connected', config: { directoryId, verifiedDomains: ['kcs.ae'] } });
  });

  it('only addresses on the verified domains can be added', async () => {
    const t = await createTestTenant(db);
    await repo.connectMicrosoft(t.scope, {
      directoryId: `dir-${newTraceId()}`,
      displayName: 'Microsoft 365',
      verifiedDomains: ['kcs.ae'],
      at: new Date(),
    });
    expect(
      await repo.addMailbox(t.scope, { kind: 'outlook', address: 'Quotes@KCS.ae', purpose: 'quotes' }),
    ).toMatchObject({
      ok: true,
    });
    expect(
      await repo.addMailbox(t.scope, { kind: 'outlook', address: 'ceo@competitor.ae', purpose: 'general' }),
    ).toEqual({
      ok: false,
      reason: 'domain',
    });
  });
});

describe('newMessagesToRetry', () => {
  it('finds old new messages, unless the coordinator is off or the AI already failed', async () => {
    const t = await createTestTenant(db);
    const [conn] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: connections.id });
    const old = new Date(Date.now() - 3_600_000);
    const insert = (processingError: string | null) =>
      unwrap(db)
        .insert(messages)
        .values({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: newTraceId(),
          status: 'new',
          processingError,
          createdAt: old,
        })
        .returning({ id: messages.id })
        .then((r) => r[0]!.id);
    const stuck = await insert(null);
    const crewOff = await insert(repo.CREW_OFF_NOTE);
    const waitingForAi = await insert('Waiting for AI');
    const ids = async () => (await repo.newMessagesToRetry(asSystem(db), new Date(), 5000)).map((r) => r.id);
    expect(await ids()).toEqual(expect.arrayContaining([stuck, crewOff]));
    expect(await ids()).not.toContain(waitingForAi);
    await unwrap(db)
      .insert(tenantCrew)
      .values({ tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'off' })
      .onConflictDoUpdate({ target: [tenantCrew.tenantId, tenantCrew.roleKey], set: { mode: 'off' } });
    expect(await ids()).not.toContain(stuck);
  });

  it('live mail comes before past emails, and says which is which (pilot readiness)', async () => {
    // During a 90-day import thousands of past emails are still `new`: the 200 picked must not all be them.
    const t = await createTestTenant(db);
    const [conn] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: connections.id });
    const insert = (source: 'live' | 'upload', createdAt: Date) =>
      unwrap(db)
        .insert(messages)
        .values({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email',
          direction: 'inbound',
          externalId: newTraceId(),
          status: 'new',
          source,
          createdAt,
        })
        .returning({ id: messages.id })
        .then((r) => r[0]!.id);
    const past = await insert('upload', new Date(Date.now() - 7_200_000));
    const live = await insert('live', new Date(Date.now() - 3_600_000));
    const rows = (await repo.newMessagesToRetry(asSystem(db), new Date(), 5000)).filter((r) =>
      [past, live].includes(r.id),
    );
    expect(rows).toEqual([
      { id: live, tenantId: t.id, history: false },
      { id: past, tenantId: t.id, history: true },
    ]);
  });
});
