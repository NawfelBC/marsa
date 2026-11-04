import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { MemoryForwardingMailbox, type InternalMessage, type Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import type { JobName } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DAILY_FORWARD_LIMIT,
  forwardingSyncJob,
  MAX_MESSAGE_ATTEMPTS,
  type ForwardingDeps,
} from './jobs/forwarding-sync';

// forwarding.sync (B102) against an in-memory mailbox with the IMAP client's interface: never the real
// Spacemail server. Routing, the sender allowlist, anti-spoofing, unwrapping, duplicates, the cursor
// across restarts and a UIDVALIDITY change.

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

async function tenantWithAlias(domain: string) {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Fwd ${suffix}`, slug: `fwd-${suffix}`, refPrefix: 'FWD' })
    .returning({ id: schema.tenants.id });
  const alias = `t${suffix}@usemarsa.test`;
  const [c] = await rawDb(db)
    .insert(schema.connections)
    .values({
      tenantId: t!.id,
      kind: 'forwarding',
      status: 'connected',
      displayName: 'Email forwarding',
      config: { address: alias, allowedSenderDomains: [domain], allowedSenderAddresses: ['owner@gmail.com'] },
    })
    .returning({ id: schema.connections.id });
  return { tenantId: t!.id, connectionId: c!.id, alias };
}

function forward(input: {
  to: string;
  from?: string;
  subject?: string;
  messageId?: string;
  auth?: string | null;
  cc?: string;
  body?: string;
}) {
  const from = input.from ?? 'Imran Qureshi <imran@khaleej.test>';
  const domain = /@([^>]+)>?$/.exec(from)?.[1] ?? 'khaleej.test';
  const auth =
    input.auth === undefined
      ? `mx.spacemail.com; dkim=pass header.d=${domain}; spf=pass smtp.mailfrom=x@${domain}; dmarc=pass header.from=${domain}`
      : input.auth;
  return [
    `Delivered-To: ${input.to}`,
    ...(auth === null ? [] : [`Authentication-Results: ${auth}`]),
    `From: ${from}`,
    `To: ${input.to}`,
    ...(input.cc ? [`Cc: ${input.cc}`] : []),
    `Subject: ${input.subject ?? 'FW: RFQ 480 kg DXB-FRA'}`,
    'Date: Tue, 27 Oct 2026 09:30:00 +0400',
    `Message-ID: ${input.messageId ?? `<${newTraceId()}@khaleej.test>`}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    input.body ??
      [
        'Please price.',
        '',
        '________________________________',
        'From: Hassan Al Majid <hassan@almajid.test>',
        'Sent: Monday, October 26, 2026 9:41 AM',
        'To: quotes@khaleej.test',
        'Subject: RFQ 480 kg DXB-FRA',
        '',
        'Kindly quote 480 kg Dubai to Frankfurt.',
      ].join('\r\n'),
  ].join('\r\n');
}

const ANOTHER_REQUEST = [
  'Please price this one too.',
  '',
  '________________________________',
  'From: Hassan Al Majid <hassan@almajid.test>',
  'Sent: Monday, October 26, 2026 11:05 AM',
  'To: quotes@khaleej.test',
  'Subject: RFQ 2x40HC Jebel Ali to Dammam',
  '',
  'Kindly quote 2 x 40HC Jebel Ali to Dammam.',
].join('\r\n');

function deps(
  mailbox: MemoryForwardingMailbox,
  account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`,
) {
  const sent: Array<{ name: JobName; payload: Record<string, unknown> }> = [];
  const notified: InternalMessage[] = [];
  const notifier: Notifier = { notify: async (m) => (notified.push(m), { emailed: [], notified: [] }) };
  const d: ForwardingDeps = {
    db,
    system: () => asSystem(db),
    storage: new FakeStorage(),
    notifier,
    clock,
    log,
    send: async (name, payload) => void sent.push({ name, payload }),
    env: {
      FORWARDING_IMAP_HOST: 'imap.test',
      FORWARDING_IMAP_PORT: 993,
      FORWARDING_IMAP_USER: account,
      FORWARDING_IMAP_PASSWORD: 'not-a-real-password',
      FORWARDING_AUTHSERV_ID: 'mx.spacemail.com',
    },
    mailbox: () => mailbox,
  };
  return { d, sent, notified, run: () => forwardingSyncJob(d)(), account };
}

const messagesOf = (tenantId: string) =>
  rawDb(db).select().from(schema.messages).where(eq(schema.messages.tenantId, tenantId));
const rejectionsOf = (account: string) =>
  rawDb(db)
    .select()
    .from(schema.forwardingRejections)
    .where(eq(schema.forwardingRejections.account, account));

describe('forwarding.sync (B102)', () => {
  it('routes to the alias’s tenant, unwraps the original, keeps who forwarded it, files it in Processed', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const b = await tenantWithAlias('acme.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(forward({ to: a.alias }));
    const { run, sent, notified } = deps(box);
    await run();

    const [m] = await messagesOf(a.tenantId);
    expect(m).toMatchObject({
      connectionId: a.connectionId,
      fromAddress: 'hassan@almajid.test',
      fromName: 'Hassan Al Majid',
      subject: 'RFQ 480 kg DXB-FRA',
      forwardedByAddress: 'imran@khaleej.test',
      forwardedByName: 'Imran Qureshi',
      status: 'new',
    });
    expect(m!.bodyText).toContain('Kindly quote 480 kg');
    // The original's date, not the forward's.
    expect(m!.receivedAt?.toISOString()).toBe('2026-10-26T05:41:00.000Z');
    // Tenant B never sees it.
    expect(await messagesOf(b.tenantId)).toHaveLength(0);
    expect(box.inbox).toHaveLength(0);
    expect(box.folders.Processed).toHaveLength(1);
    expect(sent.filter((s) => s.name === 'message.received').map((s) => s.payload.tenantId)).toEqual([
      a.tenantId,
    ]);
    expect(notified).toHaveLength(0);
    const [conn] = await rawDb(db)
      .select()
      .from(schema.connections)
      .where(eq(schema.connections.id, a.connectionId));
    expect(conn!.lastSyncAt).not.toBeNull();
  });

  it.each([
    ['sender_not_allowed', (a: string) => forward({ to: a, from: 'Mallory <mallory@evil.test>' })],
    ['no_alias', () => forward({ to: 'pilot@usemarsa.test' })],
    [
      'auth_failed',
      (a: string) =>
        forward({ to: a, auth: 'mx.spacemail.com; dmarc=fail (p=REJECT) header.from=khaleej.test' }),
    ],
    // B120: a spoofed allowlisted forwarder whose domain has no DMARC passes nothing; it is refused.
    [
      'auth_failed',
      (a: string) =>
        forward({ to: a, auth: 'mx.spacemail.com; spf=fail smtp.mailfrom=x@khaleej.test; dkim=none' }),
    ],
    [
      'auth_failed',
      (a: string) =>
        forward({
          to: a,
          auth: 'mx.spacemail.com; dkim=pass header.d=evil.test; spf=softfail smtp.mailfrom=x@khaleej.test; dmarc=none header.from=khaleej.test',
        }),
    ],
    ['auth_missing', (a: string) => forward({ to: a, auth: null })],
  ] as const)('%s → Rejected, nothing stored in any tenant, operator alerted once', async (reason, build) => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(build(a.alias));
    const { run, notified, account } = deps(box);
    await run();
    await run();
    expect(await messagesOf(a.tenantId)).toHaveLength(0);
    expect(box.folders.Rejected).toHaveLength(1);
    expect((await rejectionsOf(account)).map((r) => r.reason)).toEqual([reason]);
    expect(notified).toHaveLength(1);
    expect(notified[0]!.recipients).toEqual([{ operatorAlert: true }]);
    // The alias's tenant once routed, so internalNotify can hold the email for a demo or leaving tenant.
    expect(notified[0]!.tenantId).toBe(reason === 'no_alias' ? null : a.tenantId);
  });

  it('two tenants’ aliases on one message → Rejected, never guessed', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const b = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(forward({ to: a.alias, cc: b.alias }));
    const { run, account } = deps(box);
    await run();
    expect(await messagesOf(a.tenantId)).toHaveLength(0);
    expect(await messagesOf(b.tenantId)).toHaveLength(0);
    expect((await rejectionsOf(account))[0]?.reason).toBe('several_tenants');
  });

  it('the allowed extra address may forward (aligned gmail.com DKIM)', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(
      forward({
        to: a.alias,
        auth: 'mx.spacemail.com; dkim=pass header.d=gmail.com; spf=pass smtp.mailfrom=owner@gmail.com',
        from: 'Owner <owner@gmail.com>',
      }),
    );
    await deps(box).run();
    expect((await messagesOf(a.tenantId))[0]?.forwardedByAddress).toBe('owner@gmail.com');
  });

  it('the same forward delivered twice is stored once; both copies leave INBOX', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    const raw = forward({ to: a.alias, messageId: '<same-forward@khaleej.test>' });
    box.deliver(raw);
    box.deliver(raw);
    const { run, sent } = deps(box);
    await run();
    expect(await messagesOf(a.tenantId)).toHaveLength(1);
    expect(box.folders.Processed).toHaveLength(2);
    expect(sent.filter((s) => s.name === 'mail.batch_summary')).toHaveLength(1);
  });

  it('the cursor survives a restart: a run that fails half-way resumes at the next message', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    // Messages left in INBOX (a move that did not happen) are not read again below the cursor.
    box.moveTo = async () => undefined;
    box.deliver(forward({ to: a.alias }));
    box.deliver(forward({ to: a.alias }));
    const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
    const first = deps(box, account);
    const realFetch = box.fetchRaw.bind(box);
    let calls = 0;
    box.fetchRaw = async (uid) => {
      if (++calls === 2) throw new Error('connection reset');
      return realFetch(uid);
    };
    await expect(first.run()).rejects.toThrow('connection reset');
    expect(await messagesOf(a.tenantId)).toHaveLength(1);
    const [state] = await rawDb(db)
      .select()
      .from(schema.forwardingMailboxState)
      .where(eq(schema.forwardingMailboxState.account, account));
    expect(state).toMatchObject({ lastUid: 1, uidValidity: '1', lastError: 'connection reset' });

    // A new worker process: fresh deps, the same database.
    await deps(box, account).run();
    expect(await messagesOf(a.tenantId)).toHaveLength(2);
    await deps(box, account).run();
    expect(await messagesOf(a.tenantId)).toHaveLength(2);
  });

  it('the same customer email forwarded by two people is stored once: one quote (pilot readiness)', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.moveTo = async () => undefined;
    box.deliver(forward({ to: a.alias }));
    box.deliver(forward({ to: a.alias, from: 'Sara <sara@khaleej.test>' }));
    const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
    const { run, sent } = deps(box, account);
    await run();
    const stored = await messagesOf(a.tenantId);
    expect(stored).toHaveLength(2);
    // The second copy is set aside as a duplicate: only the first goes on to be priced.
    expect(sent.filter((s) => s.name === 'mail.batch_summary')[0]?.payload.messageIds).toHaveLength(1);
  });

  it('a UIDVALIDITY change reads INBOX again without storing anything twice', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.moveTo = async () => undefined;
    box.deliver(forward({ to: a.alias }));
    const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
    await deps(box, account).run();
    box.renumber('2');
    // Another customer email (the same original forwarded again would be one email, as tested below).
    box.deliver(forward({ to: a.alias, body: ANOTHER_REQUEST }));
    const { run, sent } = deps(box, account);
    await run();
    expect(await messagesOf(a.tenantId)).toHaveLength(2);
    // Both are looked at again (and the old one is recognised), only the new one is new.
    expect(sent.filter((s) => s.name === 'mail.batch_summary')[0]?.payload.messageIds).toHaveLength(1);
  });

  it(`past ${DAILY_FORWARD_LIMIT} forwarded emails in 24 hours: rejected, the operator told once`, async () => {
    const a = await tenantWithAlias('khaleej.test');
    await rawDb(db)
      .insert(schema.messages)
      .values(
        Array.from({ length: DAILY_FORWARD_LIMIT }, (_, i) => ({
          tenantId: a.tenantId,
          connectionId: a.connectionId,
          channel: 'email' as const,
          direction: 'inbound' as const,
          externalId: `bulk-${i}`,
          status: 'processed' as const,
          receivedAt: clock.now(),
        })),
      );
    const box = new MemoryForwardingMailbox();
    box.deliver(forward({ to: a.alias }));
    box.deliver(forward({ to: a.alias }));
    const { run, notified, account } = deps(box);
    await run();
    expect(await messagesOf(a.tenantId)).toHaveLength(DAILY_FORWARD_LIMIT);
    expect((await rejectionsOf(account)).map((r) => r.reason)).toEqual(['rate_limited', 'rate_limited']);
    expect(notified).toHaveLength(1);
  });

  it('without IMAP settings the job does nothing', async () => {
    const box = new MemoryForwardingMailbox();
    const { d } = deps(box);
    await forwardingSyncJob({ ...d, env: { FORWARDING_IMAP_PORT: 993 } })();
    expect(box.opened).toBe(0);
  });

  it(`a message that fails ${MAX_MESSAGE_ATTEMPTS} runs in a row is moved to Rejected and the mailbox goes on`, async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(
      forward({
        to: a.alias,
        subject: 'Poison',
        body: 'see file',
      }).replace('Content-Type: text/plain; charset=utf-8', 'Content-Type: multipart/mixed; boundary="B"') +
        '\r\n--B\r\nContent-Type: application/pdf; name="x.pdf"\r\nContent-Disposition: attachment; filename="x.pdf"\r\n\r\n%PDF\r\n--B--',
    );
    box.deliver(forward({ to: a.alias }));
    const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
    const { d, notified } = deps(box, account);
    // Storage refuses the poison message's attachment every time.
    const storage = new FakeStorage();
    const put = storage.put.bind(storage);
    storage.put = async (key, bytes, type) => {
      if (type === 'application/pdf') throw new Error('storage refused the file');
      return put(key, bytes, type);
    };
    const run = forwardingSyncJob({ ...d, storage });
    for (let i = 1; i < MAX_MESSAGE_ATTEMPTS; i++) await expect(run()).rejects.toThrow('storage refused');
    expect(await messagesOf(a.tenantId)).toHaveLength(0);
    await run();
    expect(box.folders.Rejected).toHaveLength(1);
    expect((await rejectionsOf(account))[0]).toMatchObject({ reason: 'unreadable' });
    expect(notified).toHaveLength(1);
    // The next message is not held up.
    expect(await messagesOf(a.tenantId)).toHaveLength(1);
    expect(box.folders.Processed).toHaveLength(1);
  });

  it('an IMAP failure is the mailbox’s, not the message’s: never quarantined', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(forward({ to: a.alias }));
    const account = `pilot-${newTraceId().slice(-8).toLowerCase()}@usemarsa.test`;
    for (let i = 0; i < MAX_MESSAGE_ATTEMPTS + 1; i++) {
      box.failNextFetch = true;
      await expect(deps(box, account).run()).rejects.toThrow('connection reset');
    }
    expect(box.folders.Rejected).toHaveLength(0);
    await deps(box, account).run();
    expect(await messagesOf(a.tenantId)).toHaveLength(1);
  });

  it('a DMARC failure claimed by another server than ours is not trusted (the header was forged)', async () => {
    const a = await tenantWithAlias('khaleej.test');
    const box = new MemoryForwardingMailbox();
    box.deliver(forward({ to: a.alias, auth: 'evil.example; dmarc=fail header.from=khaleej.test' }));
    await deps(box).run();
    // Not ours: treated as missing, which is refused (B120), like a message without the header.
    expect(await messagesOf(a.tenantId)).toHaveLength(0);
    expect(box.folders.Rejected).toHaveLength(1);
  });
});
