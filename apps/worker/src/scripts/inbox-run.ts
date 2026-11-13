import { randomUUID } from 'node:crypto';
import { anchorFromInstant, anchorNow, CANONICAL_ANCHOR, type Anchor } from '@marsa/core/anchor';
import { parseEnv } from '@marsa/core/env';
import type { IncomingCard } from '@marsa/core/incoming';
import { newTraceId } from '@marsa/core/trace';
import { connect, forTenant, incomingRepo, systemContext, type Db, type TenantDb } from '@marsa/db';
import { createDb, rawDb, runMigrations, schema, seedDemo } from '@marsa/db/admin';
import { MemoryForwardingMailbox } from '@marsa/integrations';
import { ensureQueueSchema } from '@marsa/jobs';
import { createLogger } from '@marsa/observability';
import { and, eq, gte, sql } from 'drizzle-orm';
import { createWorker, type Worker } from '../worker';

// The live demo inbox end to end, unattended (B280): a scratch database with the demo seeded, the real
// worker in this process reading an in-memory mailbox in place of the IMAP server, guest emails dropped
// into it, and each email's "Incoming" card followed until it settles. `pnpm demo:inbox-check` runs one
// email offline from recordings; the coverage run sends many with live AI. Nothing leaves the process:
// the demo company's mailer is the demo outbox and the operator mailer is the fake one.

export interface InboxEmail {
  key: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  body: string;
  attachments?: Array<{ filename: string; contentType: string; bytes: Uint8Array }>;
}

export interface InboxResult {
  key: string;
  subject: string;
  card: IncomingCard | null;
  /** Seconds from the email in the mailbox to its card settling. */
  seconds: number;
}

export type AiMode = 'offline' | 'record' | 'live';

export const ALIAS = 'demo@usemarsa.com';
const AUTHSERV = 'mx.inbox-check.test';

function mime(e: InboxEmail, at: Date, messageId: string): Uint8Array {
  const domain = e.fromAddress.split('@')[1] ?? 'example.com';
  const head = [
    `Delivered-To: ${ALIAS}`,
    `Authentication-Results: ${AUTHSERV}; dkim=pass header.d=${domain}; spf=pass smtp.mailfrom=${e.fromAddress}; dmarc=pass header.from=${domain}`,
    `From: ${e.fromName} <${e.fromAddress}>`,
    `To: ${ALIAS}`,
    `Subject: ${encodeHeader(e.subject)}`,
    `Date: ${at.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];
  const text = Buffer.from(e.body, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');
  if (!e.attachments?.length)
    return Buffer.from(
      [
        ...head,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        text,
      ].join('\r\n'),
    );
  const b = `b-${randomUUID()}`;
  const parts = [
    `--${b}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    text,
    ...e.attachments.flatMap((a) => [
      `--${b}`,
      `Content-Type: ${a.contentType}; name="${a.filename}"`,
      `Content-Disposition: attachment; filename="${a.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(a.bytes)
        .toString('base64')
        .replace(/(.{76})/g, '$1\r\n'),
    ]),
    `--${b}--`,
  ];
  return Buffer.from([...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', ...parts].join('\r\n'));
}

/** Non-ASCII subjects (Arabic) as RFC 2047 encoded words. */
function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`;
}

async function freshDatabase(url: string) {
  const u = new URL(url);
  const name = u.pathname.slice(1);
  if (!/^marsa_inbox_[a-z0-9_]+$/.test(name)) throw new Error(`Refusing to reset database ${name}`);
  u.pathname = '/postgres';
  const admin = createDb(u.toString(), { max: 1 });
  try {
    const found = await admin.db.execute(sql`select 1 from pg_database where datname = ${name}`);
    if (found.rows.length === 0) await admin.db.execute(sql.raw(`create database ${name}`));
  } finally {
    await admin.close();
  }
  const reset = createDb(url, { max: 1 });
  try {
    await reset.db.execute(
      sql.raw(
        'create extension if not exists vector; drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade;',
      ),
    );
  } finally {
    await reset.close();
  }
  await runMigrations(url);
  await ensureQueueSchema(url);
}

function aiEnv(mode: AiMode): Record<string, string> {
  if (mode === 'live') return { AI_PROVIDER: 'gemini', AI_OFFLINE_MODE: 'false' };
  if (mode === 'record')
    return {
      AI_PROVIDER: 'fake',
      AI_FAKE_MODE: 'record',
      AI_OFFLINE_MODE: 'false',
      AI_RECORD_ONLY_MISSING: 'true',
    };
  return {
    AI_PROVIDER: 'fake',
    AI_FAKE_MODE: 'replay',
    AI_OFFLINE_MODE: 'true',
    AI_OFFLINE_LATENCY_FACTOR: '0',
    AI_OFFLINE_MIN_LATENCY_MS: '50',
  };
}

const SETTLED = new Set(['ok', 'accent', 'warn', 'crit', 'muted']);

export interface InboxSession {
  db: Db;
  tenantId: string;
  scope: TenantDb;
  worker: Worker;
  /** Drops the emails into the mailbox and reads it now. */
  send(emails: InboxEmail[]): Promise<void>;
  /** Follows each email's Incoming card until it settles (the same result for 6 s) or the time is up. */
  settle(emails: InboxEmail[], timeoutMs?: number): Promise<InboxResult[]>;
  stop(): Promise<void>;
}

/** A scratch database with the demo seeded, its inbox open to guests, and the real worker on it. */
export async function openInboxSession(options: {
  databaseUrl: string;
  ai: AiMode;
  /** Guest emails expected (the hourly cap is raised to take them). */
  capacity: number;
  log?: (line: string) => void;
}): Promise<InboxSession> {
  const say = options.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  say(`Preparing ${new URL(options.databaseUrl).pathname.slice(1)} (migrations, demo seed)…`);
  await freshDatabase(options.databaseUrl);
  // Offline, the canonical anchor and a pinned clock (the recordings are keyed on them). Live, as a walk-in
  // reset does: "Working day, now", with the demo clock running from it.
  const anchor: Anchor =
    options.ai === 'live'
      ? anchorFromInstant(new Date(), 'Asia/Dubai', { workingDay: true })
      : CANONICAL_ANCHOR;
  const appNow = options.ai === 'live' ? null : anchorNow(CANONICAL_ANCHOR);
  const handle = createDb(options.databaseUrl, { max: 1 });
  const db = connect(options.databaseUrl, { max: 2 });
  const env = parseEnv({
    ...process.env,
    ...aiEnv(options.ai),
    APP_ENV: 'test',
    DATABASE_URL: options.databaseUrl,
    ...(appNow ? { APP_NOW: appNow.toISOString() } : {}),
    MAILER_DRIVER: 'fake',
    LOG_LEVEL: process.env.INBOX_LOG_LEVEL ?? 'error',
    FORWARDING_IMAP_HOST: 'memory.inbox-check.test',
    FORWARDING_IMAP_USER: 'pilot@usemarsa.com',
    FORWARDING_IMAP_PASSWORD: 'not-a-real-password',
    FORWARDING_AUTHSERV_ID: AUTHSERV,
  });
  const box = new MemoryForwardingMailbox();
  const worker = createWorker({
    databaseUrl: options.databaseUrl,
    log: createLogger({ service: 'script', env: 'test', level: env.LOG_LEVEL }),
    version: 'inbox-check',
    healthPort: 0,
    env,
    forwardingMailbox: () => box,
  });
  const stop = async () => {
    await worker.stop().catch(() => undefined);
    await handle.close();
    await db.close();
  };
  try {
    const seeded = await seedDemo(handle.db, { anchor, password: 'inbox-check-password' });
    const cap = Math.max(30, options.capacity + 5);
    const until = new Date(Date.now() + 2 * 3_600_000);
    await rawDb(db)
      .insert(schema.demoInboxes)
      .values({ alias: ALIAS, openUntil: until, openedAt: new Date(), hourlyCap: cap })
      .onConflictDoUpdate({ target: schema.demoInboxes.alias, set: { openUntil: until, hourlyCap: cap } });
    await worker.start();
    say(`Worker started (AI ${options.ai}).`);
    const scope = forTenant(db, systemContext(seeded.tenantId, newTraceId()));
    const ids = new Map<string, string>();
    const sentAt = new Map<string, number>();
    const senders = new Map<string, string>();
    const messageOf = async (key: string) => {
      const [m] = await rawDb(db)
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.tenantId, seeded.tenantId),
            eq(schema.messages.internetMessageId, ids.get(key) ?? ''),
          ),
        )
        .limit(1);
      if (m) return m.id;
      // An inline forward is stored under its original's id: found by who forwarded it, after it was sent.
      const [f] = await rawDb(db)
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.tenantId, seeded.tenantId),
            eq(schema.messages.forwardedByAddress, (senders.get(key) ?? '').toLowerCase()),
            gte(schema.messages.createdAt, new Date((sentAt.get(key) ?? 0) - 60_000)),
          ),
        )
        .limit(1);
      return f?.id ?? null;
    };
    const cardsNow = () =>
      incomingRepo.incomingSince(scope, {
        since: new Date(Date.now() - 6 * 3_600_000),
        limit: 100,
        now: new Date(),
      });
    return {
      db,
      tenantId: seeded.tenantId,
      scope,
      worker,
      stop,
      async send(emails) {
        say(`${emails.length} email(s) to ${ALIAS}.`);
        for (const e of emails) {
          const id = `<inbox-${e.key}-${newTraceId().toLowerCase()}@inbox-check.test>`;
          ids.set(e.key, id);
          sentAt.set(e.key, Date.now());
          senders.set(e.key, e.fromAddress);
          box.deliver(mime(e, new Date(Date.now() - 30_000), id));
        }
        await worker.boss.send('forwarding.sync', {});
      },
      async settle(emails, timeoutMs = 240_000) {
        const startedAt = Math.min(...emails.map((e) => sentAt.get(e.key) ?? Date.now()));
        const results = new Map<string, InboxResult>();
        const stable = new Map<string, { label: string; since: number }>();
        const deadline = startedAt + timeoutMs + emails.length * 4_000;
        while (results.size < emails.length && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 2_000));
          const cards = await cardsNow();
          for (const e of emails) {
            if (results.has(e.key)) continue;
            const id = await messageOf(e.key);
            const card = id ? (cards.find((c) => c.id === id) ?? null) : null;
            if (!card || !SETTLED.has(card.result.tone)) continue;
            const label = `${card.result.tone}|${card.result.label}|${card.result.detail ?? ''}`;
            const seen = stable.get(e.key);
            // Settled when the same result holds for 6 seconds (a draft can follow a step that looked final).
            if (!seen || seen.label !== label) stable.set(e.key, { label, since: Date.now() });
            else if (Date.now() - seen.since >= 6_000)
              results.set(e.key, {
                key: e.key,
                subject: e.subject,
                card,
                seconds: Math.round((seen.since - (sentAt.get(e.key) ?? startedAt)) / 1000),
              });
          }
        }
        // What never settled is reported as it stands (never silently).
        const final = await cardsNow();
        for (const e of emails) {
          if (results.has(e.key)) continue;
          const id = await messageOf(e.key);
          results.set(e.key, {
            key: e.key,
            subject: e.subject,
            card: id ? (final.find((c) => c.id === id) ?? null) : null,
            seconds: Math.round((Date.now() - (sentAt.get(e.key) ?? startedAt)) / 1000),
          });
        }
        return emails.map((e) => results.get(e.key)!);
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function runInbox(options: {
  databaseUrl: string;
  ai: AiMode;
  emails: InboxEmail[];
  /** Per email, from its delivery (default 4 minutes). */
  timeoutMs?: number;
  log?: (line: string) => void;
}): Promise<InboxResult[]> {
  const session = await openInboxSession({
    databaseUrl: options.databaseUrl,
    ai: options.ai,
    capacity: options.emails.length,
    ...(options.log ? { log: options.log } : {}),
  });
  try {
    await session.send(options.emails);
    return await session.settle(options.emails, options.timeoutMs);
  } finally {
    await session.stop();
  }
}

/** One line per step and the result, for the console and the report. */
export function describeResult(r: InboxResult): string {
  if (!r.card) return `${r.key}: NOT STORED (rejected or never read) · ${r.subject}`;
  const steps = r.card.steps.map(
    (s) => `${s.state === 'done' ? '✓' : s.state === 'failed' ? '✗' : '…'} ${s.label}`,
  );
  return [
    `${r.key} · ${r.subject} (${r.seconds}s)`,
    ...steps.map((s) => `    ${s}`),
    `    → ${r.card.result.label}${r.card.result.detail ? ` · ${r.card.result.detail}` : ''}`,
  ].join('\n');
}
