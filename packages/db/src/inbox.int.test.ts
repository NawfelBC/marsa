import { newTraceId } from '@marsa/core/trace';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestTenant, testDb, type TestTenant } from '../test/factories';
import { approvalsRepo, inboxRepo as repo } from './repos';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { unwrap } from './scope';
import {
  connections,
  contacts,
  memoryItems,
  messages,
  organizations,
  shipmentEvents,
  shipments,
} from './schema';

// The Operations Coordinator's data (02 §3.1): stored once, thread and reference lookups, sender
// identification, the result of processing with its timeline events, and manual links.

const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T05:46:00Z');
let t: TestTenant;
let connectionId: string;
let customerId: string;
let otherCustomerId: string;
let s1: string;
let s2: string;
let closed: string;

const inbound = (over: Partial<repo.InboundMessageInput> = {}): repo.InboundMessageInput => ({
  connectionId,
  mailboxId: null,
  channel: 'email',
  externalId: newTraceId(),
  internetMessageId: `<${newTraceId()}@mail.test>`,
  threadExternalId: null,
  fromAddress: 'sana@bluewave-logistics.in',
  fromName: 'Sana Iyer',
  to: ['ops@kcs.test'],
  cc: [],
  subject: 'Documents for the shipment',
  bodyText: 'Please find attached.',
  bodyHtmlSanitized: null,
  receivedAt: now,
  headers: {},
  rawStorageKey: null,
  ...over,
});

async function shipment(ref: string, refs: string[], customer: string, stage = 'in_transit') {
  const [row] = await unwrap(db)
    .insert(shipments)
    .values({
      tenantId: t.id,
      ref,
      mode: 'sea_fcl',
      direction: 'import',
      stage: stage as 'in_transit',
      customerId: customer,
      refsNormalized: refs,
      updatedAt: now,
    })
    .returning({ id: shipments.id });
  return row!.id;
}

beforeAll(async () => {
  t = await createTestTenant(db);
  const [c] = await unwrap(db)
    .insert(connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
    .returning({ id: connections.id });
  connectionId = c!.id;
  const [o1, o2] = await unwrap(db)
    .insert(organizations)
    .values([
      {
        tenantId: t.id,
        name: 'Bluewave Logistics',
        kind: 'partner_agent',
        nameNormalized: 'bluewave logistics',
        emailDomains: ['bluewave-logistics.in'],
      },
      {
        tenantId: t.id,
        name: 'Al Majid Trading',
        nameNormalized: 'al majid trading',
        kind: 'customer',
        emails: ['hassan@almajid.ae'],
      },
    ])
    .returning({ id: organizations.id });
  customerId = o1!.id;
  otherCustomerId = o2!.id;
  await unwrap(db).insert(contacts).values({
    tenantId: t.id,
    organizationId: customerId,
    name: 'Sana Iyer',
    email: 'Sana@Bluewave-Logistics.in',
  });
  s1 = await shipment('T-10318', ['T10318', 'MSCU6612083'], otherCustomerId);
  s2 = await shipment('T-10342', ['T10342', 'MEDU7724519'], customerId);
  closed = await shipment('T-10001', ['T10001'], customerId, 'closed');
});

describe('storeInbound', () => {
  it('stores a message once, whether the webhook or the poll delivers it', async () => {
    const input = inbound();
    const first = await repo.storeInbound(t.scope, input);
    const again = await repo.storeInbound(t.scope, { ...input, subject: 'changed' });
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ id: first.id, created: false, status: 'new' });
    const rows = await unwrap(db).select().from(messages).where(eq(messages.externalId, input.externalId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'new',
      direction: 'inbound',
      subject: 'Documents for the shipment',
    });
  });

  it('keeps attachments with the message for processing', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound());
    await repo.attachFile(t.scope, {
      messageId: id,
      storageKey: `test/${newTraceId()}.pdf`,
      filename: 'packing-list.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1200,
      sha256: 'a'.repeat(64),
      source: 'email_attachment',
    });
    const m = await repo.getForProcessing(t.scope, id);
    expect(m!.attachments.map((a) => a.filename)).toEqual(['packing-list.pdf']);
  });
});

describe('lookups', () => {
  it('follows the thread: same conversation, or a reply to a stored message', async () => {
    const thread = `conv-${newTraceId()}`;
    const first = await repo.storeInbound(t.scope, inbound({ threadExternalId: thread }));
    await repo.applyProcessing(t.scope, first.id, {
      status: 'processed',
      shipmentId: s2,
      linkMethod: 'reference_match',
    });
    const reply = await repo.storeInbound(t.scope, inbound({ threadExternalId: thread }));
    expect(
      await repo.threadShipment(t.scope, { messageId: reply.id, threadExternalId: thread, replyTo: [] }),
    ).toBe(s2);
    const [stored] = await unwrap(db).select().from(messages).where(eq(messages.id, first.id));
    expect(
      await repo.threadShipment(t.scope, {
        messageId: reply.id,
        threadExternalId: null,
        replyTo: [stored!.internetMessageId!],
      }),
    ).toBe(s2);
    expect(
      await repo.threadShipment(t.scope, { messageId: reply.id, threadExternalId: null, replyTo: [] }),
    ).toBeNull();
  });

  it('finds shipments by normalised references, per value', async () => {
    const found = await repo.shipmentsByReferences(t.scope, ['MSCU6612083', 'T10342', 'NOPE123456']);
    expect(found.get('MSCU6612083')).toEqual([s1]);
    expect(found.get('T10342')).toEqual([s2]);
    expect(found.get('NOPE123456')).toEqual([]);
  });

  it('offers open shipments as link candidates, the sender organization first', async () => {
    const candidates = await repo.linkCandidates(t.scope, {
      organizationId: customerId,
      since: new Date(now.getTime() - 90 * 86_400_000),
    });
    const ids = candidates.map((c) => c.shipmentId);
    expect(ids[0]).toBe(s2);
    expect(ids).toContain(s1);
    expect(ids).not.toContain(closed);
  });

  it('identifies the sender by contact, organization email, then domain unless it is free mail', async () => {
    expect(
      await repo.findSender(t.scope, {
        email: 'sana@bluewave-logistics.in',
        domain: null,
        domainUsable: true,
      }),
    ).toMatchObject({ organizationId: customerId, contactId: expect.any(String) });
    expect(
      await repo.findSender(t.scope, { email: 'Hassan@AlMajid.ae', domain: null, domainUsable: true }),
    ).toEqual({ organizationId: otherCustomerId, contactId: null });
    expect(
      await repo.findSender(t.scope, {
        email: 'ravi@bluewave-logistics.in',
        domain: 'bluewave-logistics.in',
        domainUsable: true,
      }),
    ).toEqual({ organizationId: customerId, contactId: null });
    expect(
      await repo.findSender(t.scope, {
        email: 'someone@almajid.ae',
        domain: 'almajid.ae',
        domainUsable: true,
      }),
    ).toEqual({ organizationId: otherCustomerId, contactId: null });
    expect(
      await repo.findSender(t.scope, { email: 'x@gmail.com', domain: 'gmail.com', domainUsable: false }),
    ).toEqual({ organizationId: null, contactId: null });
  });

  it('recognises what Marsa itself sent', async () => {
    const id = `<${newTraceId()}@marsa.test>`;
    await unwrap(db).insert(messages).values({
      tenantId: t.id,
      connectionId,
      channel: 'email',
      direction: 'outbound',
      externalId: newTraceId(),
      internetMessageId: id,
    });
    expect(await repo.isOwnMessage(t.scope, id)).toBe(true);
    expect(await repo.isOwnMessage(t.scope, '<other@x>')).toBe(false);
    expect(await repo.isOwnMessage(t.scope, null)).toBe(false);
  });
});

describe('applyProcessing', () => {
  it('writes the outcome and the timeline events once, with "also mentioned" on other shipments', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'T-10342 and T-10318' }));
    const result = {
      status: 'processed' as const,
      shipmentId: s2,
      linkMethod: 'reference_match' as const,
      linkConfidence: 1,
    };
    const event = { title: 'T-10342 and T-10318', alsoMentioned: [s1], occurredAt: now };
    await repo.applyProcessing(t.scope, id, result, event);
    await repo.applyProcessing(t.scope, id, result, event);
    const events = await unwrap(db).select().from(shipmentEvents).where(eq(shipmentEvents.messageId, id));
    expect(events.map((e) => [e.shipmentId, e.kind]).sort()).toEqual(
      [
        [s1, 'also_mentioned'],
        [s2, 'email_linked'],
      ].sort(),
    );
    expect(events.every((e) => e.actorRoleKey === 'operations_coordinator')).toBe(true);
  });

  it('lists messages that need a person', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Which shipment?' }));
    await repo.applyProcessing(t.scope, id, { status: 'needs_review', organizationId: customerId });
    const list = await repo.needsReview(t.scope);
    expect(list.find((m) => m.id === id)).toMatchObject({
      subject: 'Which shipment?',
      organizationName: 'Bluewave Logistics',
    });
  });
});

describe('linkManually', () => {
  it('links, writes the timeline and a memory example, and refuses foreign shipments', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Unclear email' }));
    await repo.applyProcessing(t.scope, id, { status: 'needs_review', organizationId: customerId });
    const user = t.owner.id;
    expect(await repo.linkManually(t.scope, { messageId: id, shipmentId: s2, userId: user, now })).toBe(true);
    const [m] = await unwrap(db).select().from(messages).where(eq(messages.id, id));
    expect(m).toMatchObject({ shipmentId: s2, linkMethod: 'manual', status: 'processed' });
    const [memory] = await unwrap(db)
      .select()
      .from(memoryItems)
      .where(and(eq(memoryItems.tenantId, t.id), eq(memoryItems.promptKey, 'message.link_shipment')));
    expect(memory).toMatchObject({
      kind: 'example',
      crewRoleKey: 'operations_coordinator',
      scope: { organizationId: customerId },
    });
    const other = await createTestTenant(db);
    expect(await repo.linkManually(other.scope, { messageId: id, shipmentId: s2, userId: user, now })).toBe(
      false,
    );
  });
});

describe('sorting by a person', () => {
  const linkQuestion = (messageId: string) =>
    approvalsRepo.createApproval(
      t.scope,
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'link_message',
        title: 'Which shipment?',
        payload: { messageId, candidateShipmentIds: [s1, s2] },
        idempotencyKey: `link_message:${messageId}`,
      },
      { rules: DEFAULT_RULES, now },
    );

  it('a manual link withdraws the pending link question (D10)', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Which one?' }));
    await repo.applyProcessing(t.scope, id, { status: 'needs_review' });
    const question = await linkQuestion(id);
    await repo.linkManually(t.scope, { messageId: id, shipmentId: s1, userId: t.owner.id, now });
    expect((await approvalsRepo.getApproval(t.scope, question.id))!).toMatchObject({
      status: 'cancelled',
      decisionNote: 'Linked by a person to T-10318',
    });
  });

  it('"not about a shipment" leaves the review list, once, and withdraws the question', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Lunch on Thursday?' }));
    await repo.applyProcessing(t.scope, id, { status: 'needs_review' });
    const question = await linkQuestion(id);
    const before = await repo.needsReviewCount(t.scope);
    expect(await repo.dismissReview(t.scope, id)).toBe(true);
    expect(await repo.dismissReview(t.scope, id)).toBe(false);
    expect(await repo.needsReviewCount(t.scope)).toBe(before - 1);
    expect((await repo.messageDetail(t.scope, id))!).toMatchObject({ status: 'processed', shipmentId: null });
    expect((await approvalsRepo.getApproval(t.scope, question.id))!.status).toBe('cancelled');
  });

  it('lists messages still waiting for the AI after the last retry', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Waiting' }));
    await repo.applyProcessing(t.scope, id, { status: 'new', processingError: 'Waiting for AI' });
    expect((await repo.needsReview(t.scope)).find((m) => m.id === id)).toMatchObject({ status: 'new' });
  });
});

describe('review fixes (B52)', () => {
  it('an email reaching two mailboxes is stored twice but processed once', async () => {
    const [second] = await unwrap(db)
      .insert(connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Second mailbox' })
      .returning({ id: connections.id });
    const internetMessageId = `<${newTraceId()}@bluewave.in>`;
    const first = await repo.storeInbound(t.scope, inbound({ internetMessageId }));
    const copy = await repo.storeInbound(t.scope, inbound({ internetMessageId, connectionId: second!.id }));
    expect(first).toMatchObject({ created: true, duplicate: false, status: 'new' });
    expect(copy).toMatchObject({ created: true, duplicate: true, status: 'ignored' });
    expect((await repo.messageDetail(t.scope, copy.id))!).toMatchObject({
      ignoredReason: 'duplicate',
      classification: 'other',
    });
    // The same copy delivered again is a plain repeat, still marked as the duplicate.
    expect(
      await repo.storeInbound(
        t.scope,
        inbound({ internetMessageId, connectionId: second!.id, externalId: 'x' }),
      ),
    ).toMatchObject({
      duplicate: true,
    });
  });

  it('a repeat reports the stored status, so a message never processed is queued again', async () => {
    const input = inbound();
    await repo.storeInbound(t.scope, input);
    expect(await repo.storeInbound(t.scope, input)).toMatchObject({ created: false, status: 'new' });
  });

  it('processing writes only while the message is new: a person who linked it first wins', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Race' }));
    await repo.linkManually(t.scope, { messageId: id, shipmentId: s1, userId: t.owner.id, now });
    const written = await repo.applyProcessing(
      t.scope,
      id,
      { status: 'needs_review', shipmentId: null },
      undefined,
      { onlyIfNew: true },
    );
    expect(written).toBe(false);
    expect((await repo.messageDetail(t.scope, id))!).toMatchObject({ status: 'processed', shipmentId: s1 });
  });

  it('timeline events are written once per email, shipment and kind', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Twice' }));
    const result = { status: 'processed' as const, shipmentId: s2, linkMethod: 'reference_match' as const };
    const event = { title: 'Twice', alsoMentioned: [s1], occurredAt: now };
    await repo.applyProcessing(t.scope, id, result, event);
    await repo.applyProcessing(t.scope, id, result, event);
    expect(
      await unwrap(db).select().from(shipmentEvents).where(eq(shipmentEvents.messageId, id)),
    ).toHaveLength(2);
  });

  it('relinking moves the email off the wrong shipment timeline', async () => {
    const { id } = await repo.storeInbound(t.scope, inbound({ subject: 'Wrong first' }));
    await repo.applyProcessing(
      t.scope,
      id,
      { status: 'processed', shipmentId: s1, linkMethod: 'ai' },
      {
        title: 'Wrong first',
        alsoMentioned: [],
        occurredAt: now,
      },
    );
    await repo.linkManually(t.scope, { messageId: id, shipmentId: s2, userId: t.owner.id, now });
    const events = await unwrap(db).select().from(shipmentEvents).where(eq(shipmentEvents.messageId, id));
    expect(events.map((e) => [e.shipmentId, e.kind])).toEqual([[s2, 'email_linked']]);
  });

  it('link candidates say which belong to the sender', async () => {
    const rows = await repo.linkCandidates(t.scope, { organizationId: customerId, since: new Date(0) });
    expect(rows.find((r) => r.shipmentId === s2)?.ownOrganization).toBe(true);
    expect(rows.find((r) => r.shipmentId === s1)?.ownOrganization).toBe(false);
  });
});
