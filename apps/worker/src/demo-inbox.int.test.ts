import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, forwardingRepo, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { MemoryForwardingMailbox, type InternalMessage, type Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { forwardingSyncJob, type ForwardingDeps } from './jobs/forwarding-sync';

// The live demo inbox (B280) on the in-memory mailbox: guests on a demo company while it is open, never on
// a real one; anti-spoofing unchanged; the hourly cap; extra senders; a direct email; the stream event at
// storage; the demo clock; and the fast re-read while open.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
afterEach(() => rawDb(db).delete(schema.demoInboxes));
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const NOW = new Date('2026-11-14T06:00:00Z');
const clock = fixedClock(NOW);
const HOUR = 3_600_000;

async function tenantWithAlias(isDemo: boolean) {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Demo ${suffix}`, slug: `demo-${suffix}`, refPrefix: 'DMO', isDemo })
    .returning({ id: schema.tenants.id });
  const alias = `d${suffix}@usemarsa.test`;
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({
      tenantId: t!.id,
      kind: 'forwarding',
      status: 'connected',
      displayName: 'Email forwarding',
      config: { address: alias, allowedSenderDomains: [], allowedSenderAddresses: ['nawfel@usemarsa.test'] },
    })
    .returning({ id: schema.connections.id });
  return { tenantId: t!.id, connectionId: c!.id, alias };
}

async function openInbox(alias: string, over: Partial<typeof schema.demoInboxes.$inferInsert> = {}) {
  await rawDb(db)
    .insert(schema.demoInboxes)
    .values({ alias, openUntil: new Date(NOW.getTime() + 2 * HOUR), openedAt: NOW, ...over });
}

const authFor = (domain: string) =>
  `mx.spacemail.com; dkim=pass header.d=${domain}; spf=pass smtp.mailfrom=x@${domain}; dmarc=pass header.from=${domain}`;

function email(input: {
  to: string;
  from?: string;
  subject?: string;
  auth?: string | null;
  body?: string;
  date?: string;
}) {
  const from = input.from ?? 'Layla Haddad <layla.haddad@gmail.com>';
  const domain = /@([^>]+)>?$/.exec(from)?.[1] ?? 'gmail.com';
  const auth = input.auth === undefined ? authFor(domain) : input.auth;
  return [
    `Delivered-To: ${input.to}`,
    ...(auth === null ? [] : [`Authentication-Results: ${auth}`]),
    `From: ${from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject ?? 'Quote please: 2 pallets Jebel Ali to Riyadh'}`,
    `Date: ${input.date ?? 'Sat, 14 Nov 2026 09:58:00 +0400'}`,
    `Message-ID: <${newTraceId()}@gmail.com>`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    input.body ?? 'Hi, can you quote 2 pallets, 640 kg, from Jebel Ali to Riyadh by truck? Thanks, Layla',
  ].join('\r\n');
}

function deps(mailbox: MemoryForwardingMailbox, env: Partial<ForwardingDeps['env']> = {}) {
  const sent: Array<{ name: JobName; payload: Record<string, unknown>; startAfterSeconds?: number }> = [];
  const notified: InternalMessage[] = [];
  const notifier: Notifier = { notify: async (m) => (notified.push(m), { emailed: [], notified: [] }) };
  const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
  const d: ForwardingDeps = {
    db,
    system: () => asSystem(db),
    storage: new FakeStorage(),
    notifier,
    clock,
    log,
    send: async (name, payload, options) =>
      void sent.push({
        name,
        payload,
        ...(options?.startAfterSeconds ? { startAfterSeconds: options.startAfterSeconds } : {}),
      }),
    env: {
      FORWARDING_IMAP_HOST: 'imap.test',
      FORWARDING_IMAP_PORT: 993,
      FORWARDING_IMAP_USER: account,
      FORWARDING_IMAP_PASSWORD: 'not-a-real-password',
      FORWARDING_AUTHSERV_ID: 'mx.spacemail.com',
      ...env,
    },
    mailbox: () => mailbox,
  };
  return { sent, notified, account, run: () => forwardingSyncJob(d)() };
}

const messagesOf = (tenantId: string) =>
  rawDb(db).select().from(schema.messages).where(eq(schema.messages.tenantId, tenantId));
const reasonsOf = async (account: string) =>
  (
    await rawDb(db)
      .select()
      .from(schema.forwardingRejections)
      .where(eq(schema.forwardingRejections.account, account))
  ).map((r) => r.reason);
const inboundEvents = (tenantId: string) =>
  rawDb(db)
    .select()
    .from(schema.crewEvents)
    .where(and(eq(schema.crewEvents.tenantId, tenantId), eq(schema.crewEvents.type, 'inbound')));

describe('live demo inbox (B280)', () => {
  it('a closed demo inbox refuses a guest; nothing is stored', async () => {
    const t = await tenantWithAlias(true);
    const box = new MemoryForwardingMailbox();
    box.deliver(email({ to: t.alias }));
    const { run, account, sent } = deps(box);
    await run();
    expect(await messagesOf(t.tenantId)).toHaveLength(0);
    expect(await reasonsOf(account)).toEqual(['sender_not_allowed']);
    // Closed: no fast re-read.
    expect(sent.filter((s) => s.name === 'forwarding.sync')).toEqual([]);
  });

  it('an open demo inbox takes a guest’s direct email as the sender’s own, announces it, reads again in 12 s', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias);
    const box = new MemoryForwardingMailbox();
    box.deliver(email({ to: t.alias }));
    const { run, sent, notified } = deps(box);
    await run();
    const [m] = await messagesOf(t.tenantId);
    expect(m).toMatchObject({
      fromAddress: 'layla.haddad@gmail.com',
      fromName: 'Layla Haddad',
      forwardedByAddress: null,
      status: 'new',
    });
    expect(m!.ingestNotes).toEqual([
      `Sent straight to ${t.alias}, not forwarded: layla.haddad@gmail.com is treated as a new customer to review.`,
    ]);
    const events = await inboundEvents(t.tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({
      messageId: m!.id,
      channel: 'email',
      from: 'Layla Haddad',
      subject: 'Quote please: 2 pallets Jebel Ali to Riyadh',
      attachments: 0,
    });
    expect(sent.filter((s) => s.name === 'message.received')).toHaveLength(1);
    expect(sent.filter((s) => s.name === 'forwarding.sync')).toEqual([
      { name: 'forwarding.sync', payload: {}, startAfterSeconds: 12 },
    ]);
    expect(notified).toHaveLength(0);
    const inbox = await forwardingRepo.demoInbox(asSystem(db), t.alias);
    expect(inbox!.guestArrivals.map((d) => d.toISOString())).toEqual([NOW.toISOString()]);
  });

  it('anti-spoofing is unchanged for guests: a failed or missing authentication is refused', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias);
    const box = new MemoryForwardingMailbox();
    box.deliver(
      email({ to: t.alias, auth: 'mx.spacemail.com; dmarc=fail (p=REJECT) header.from=gmail.com' }),
    );
    box.deliver(email({ to: t.alias, auth: null }));
    box.deliver(
      email({
        to: t.alias,
        // Signed by another domain than the From: not aligned.
        auth: 'mx.spacemail.com; dkim=pass header.d=evil.test; spf=pass smtp.mailfrom=x@evil.test',
      }),
    );
    const { run, account } = deps(box);
    await run();
    expect(await messagesOf(t.tenantId)).toHaveLength(0);
    expect(await reasonsOf(account)).toEqual(['auth_failed', 'auth_missing', 'auth_failed']);
    // A refused guest does not count against the cap.
    expect((await forwardingRepo.demoInbox(asSystem(db), t.alias))!.guestArrivals).toEqual([]);
  });

  it('a real company never takes guests, even if its alias has an open demo row', async () => {
    const t = await tenantWithAlias(false);
    await openInbox(t.alias, { extraDomains: ['gulfline.test'] });
    const box = new MemoryForwardingMailbox();
    box.deliver(email({ to: t.alias }));
    box.deliver(email({ to: t.alias, from: 'Ali <ali@gulfline.test>' }));
    const { run, account } = deps(box);
    await run();
    expect(await messagesOf(t.tenantId)).toHaveLength(0);
    expect(await reasonsOf(account)).toEqual(['sender_not_allowed', 'sender_not_allowed']);
  });

  it('the hourly cap refuses guests past it, within one run too; the operator is told once', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias, { hourlyCap: 2, guestArrivals: [new Date(NOW.getTime() - 61 * 60_000)] });
    const box = new MemoryForwardingMailbox();
    for (let i = 0; i < 4; i++) box.deliver(email({ to: t.alias, subject: `Quote ${i}` }));
    // The client's own allowed sender is never capped.
    box.deliver(email({ to: t.alias, from: 'Nawfel <nawfel@usemarsa.test>', subject: 'From the presenter' }));
    const { run, account, notified } = deps(box);
    await run();
    expect((await messagesOf(t.tenantId)).map((m) => m.subject).sort()).toEqual([
      'From the presenter',
      'Quote 0',
      'Quote 1',
    ]);
    expect(await reasonsOf(account)).toEqual(['guest_limit', 'guest_limit']);
    expect(notified.filter((n) => n.title === 'A forwarded email was rejected')).toHaveLength(1);
  });

  it('one guest may send five an hour; the sixth is refused, others still get in', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias);
    const box = new MemoryForwardingMailbox();
    for (let i = 0; i < 6; i++) box.deliver(email({ to: t.alias, subject: `Layla ${i}` }));
    box.deliver(email({ to: t.alias, from: 'Omar <omar.r@outlook.com>', subject: 'Omar 0' }));
    const { run, account } = deps(box);
    await run();
    const subjects = (await messagesOf(t.tenantId)).map((m) => m.subject).sort();
    expect(subjects).toEqual(['Layla 0', 'Layla 1', 'Layla 2', 'Layla 3', 'Layla 4', 'Omar 0']);
    expect(await reasonsOf(account)).toEqual(['guest_limit']);
  });

  it('extra senders are allowed while closed and are not guests', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias, {
      openUntil: null,
      extraDomains: ['gulfline.test'],
      extraAddresses: ['sara@gmail.com'],
    });
    const box = new MemoryForwardingMailbox();
    box.deliver(email({ to: t.alias, from: 'Ali <ali@gulfline.test>' }));
    box.deliver(email({ to: t.alias, from: 'Sara <sara@gmail.com>' }));
    const { run, sent } = deps(box);
    await run();
    expect(await messagesOf(t.tenantId)).toHaveLength(2);
    expect((await forwardingRepo.demoInbox(asSystem(db), t.alias))!.guestArrivals).toEqual([]);
    expect(sent.filter((s) => s.name === 'forwarding.sync')).toEqual([]);
  });

  it('a guest’s forward is unwrapped to the original sender, as for a client', async () => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias);
    const box = new MemoryForwardingMailbox();
    box.deliver(
      email({
        to: t.alias,
        subject: 'Fwd: RFQ 1x40HC Nhava Sheva to Jebel Ali',
        body: [
          'See below',
          '',
          '---------- Forwarded message ---------',
          'From: Rohan Mehta <rohan@konkan-traders.test>',
          'Date: Sat, 14 Nov 2026 at 08:10',
          'Subject: RFQ 1x40HC Nhava Sheva to Jebel Ali',
          'To: Layla Haddad <layla.haddad@gmail.com>',
          '',
          'Please quote 1x40HC general cargo, FOB Nhava Sheva to Jebel Ali.',
        ].join('\r\n'),
      }),
    );
    const { run } = deps(box);
    await run();
    const [m] = await messagesOf(t.tenantId);
    expect(m).toMatchObject({
      fromAddress: 'rohan@konkan-traders.test',
      forwardedByAddress: 'layla.haddad@gmail.com',
      subject: 'RFQ 1x40HC Nhava Sheva to Jebel Ali',
    });
    expect(m!.ingestNotes).toEqual([]);
  });

  it.each([
    ['behind real time (the seed’s anchor)', -18 * 24 * HOUR],
    ['ahead of real time (after "Advance time")', 5 * HOUR],
  ])('demo clock %s: an email sent now reads now on the demo', async (_name, offsetMs) => {
    const t = await tenantWithAlias(true);
    await openInbox(t.alias);
    const box = new MemoryForwardingMailbox();
    // Sent two minutes before the real now.
    box.deliver(email({ to: t.alias, date: 'Sat, 14 Nov 2026 09:58:00 +0400' }));
    const businessNow = new Date(NOW.getTime() + offsetMs);
    const { run } = deps(box, { APP_NOW: businessNow.toISOString() });
    await run();
    const [m] = await messagesOf(t.tenantId);
    expect(m!.receivedAt!.toISOString()).toBe(new Date(businessNow.getTime() - 2 * 60_000).toISOString());
  });
});
