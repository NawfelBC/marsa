import type { Clock } from '@marsa/core/clock';
import { emailDomain } from '@marsa/core/inbound';
import {
  DEMO_GUEST_PER_SENDER_HOURLY,
  DEMO_INBOX_POLL_SECONDS,
  demoSenderDecision,
  type DemoInboxState,
} from '@marsa/core/demo-inbox';
import { authVerdict, routeForward, senderAllowed, SPACEMAIL_AUTHSERV_ID } from '@marsa/core/forwarding';
import { newTraceId } from '@marsa/core/trace';
import {
  forTenant,
  forwardingRepo,
  inboxRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type SystemDb,
} from '@marsa/db';
import {
  ImapFlowMailbox,
  ingestEmail,
  parseForward,
  unwrapForwarded,
  type FileStorage,
  type ForwardingMailbox,
  type Notifier,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import { BATCH_JOB, queueProcessing } from './mail-sync';

// forwarding.sync (B102): one reader for every pilot client. It reads the shared mailbox's INBOX above
// the stored UID, routes each message to the one tenant whose alias it was sent to, checks that the
// person forwarding is one of that client's people and that their domain passed authentication,
// recovers the original email from inside the forward, and hands it to the same ingestion as a
// connected mailbox. A handled message is moved to Processed, a refused one to Rejected (with an
// operator alert); nothing is ever deleted, and nothing about a refused email is stored in a tenant.

export const FORWARDING_JOB = 'forwarding.sync' satisfies JobName;

/** Forwarded emails one tenant may send in 24 hours; past it they are rejected and the operator told. */
export const DAILY_FORWARD_LIMIT = 300;
/** Larger messages are refused before they are downloaded (the provider's own limit is about 25 MB). */
export const MAX_FORWARD_BYTES = 30 * 1024 * 1024;
/** Runs in a row one message may fail before it is moved to Rejected, so it cannot block the mailbox. */
export const MAX_MESSAGE_ATTEMPTS = 3;

/** The mailbox itself failed (connection, fetch): every message is waiting, none is to blame. */
class MailboxUnavailable extends Error {}

/** Messages per run; a longer INBOX queues the next run at once. */
const BATCH = 50;

export type RejectReason =
  | 'no_alias'
  | 'several_tenants'
  | 'sender_not_allowed'
  | 'auth_failed'
  | 'auth_missing'
  | 'rate_limited'
  | 'guest_limit'
  | 'too_large'
  | 'unreadable';

const REASON_TEXT: Record<RejectReason, string> = {
  no_alias: 'it was not sent to any client’s forwarding address',
  several_tenants: 'it was sent to the forwarding addresses of more than one client',
  sender_not_allowed: 'the person who sent it is not on the client’s allowed senders',
  auth_failed: 'the sender’s domain did not pass authentication (possible spoofing)',
  auth_missing: 'our mail server added no authentication results, so the sender could not be checked',
  rate_limited: `the client passed ${DAILY_FORWARD_LIMIT} forwarded emails in 24 hours`,
  guest_limit: 'the demo inbox reached its hourly limit of guest emails',
  too_large: 'it is larger than 30 MB',
  unreadable: 'it could not be read as an email',
};

type Send = (
  job: JobName,
  payload: Record<string, unknown>,
  options?: { singletonKey?: string; singletonSeconds?: number; startAfterSeconds?: number },
) => Promise<void>;

export interface ForwardingDeps {
  db: Db;
  system: () => SystemDb;
  storage: FileStorage;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  send: Send;
  env: {
    FORWARDING_IMAP_HOST?: string | undefined;
    FORWARDING_IMAP_PORT: number;
    FORWARDING_IMAP_USER?: string | undefined;
    FORWARDING_IMAP_PASSWORD?: string | undefined;
    /** The receiving server's id in Authentication-Results; defaults to Spacemail's. */
    FORWARDING_AUTHSERV_ID?: string | undefined;
    APP_NOW?: string | undefined;
  };
  /** Tests inject an in-memory mailbox instead of the IMAP server. */
  mailbox?: () => ForwardingMailbox;
}

/** The account the cursor is kept under: the mailbox address. */
export function forwardingAccount(env: ForwardingDeps['env']): string | null {
  const { FORWARDING_IMAP_HOST: host, FORWARDING_IMAP_USER: user, FORWARDING_IMAP_PASSWORD: pass } = env;
  return host && user && pass ? user.toLowerCase() : null;
}

export function forwardingSyncJob(deps: ForwardingDeps) {
  return async (): Promise<void> => {
    const account = forwardingAccount(deps.env);
    if (!account) {
      deps.log.debug({ event: 'forwarding.not_configured' });
      return;
    }
    const mailbox =
      deps.mailbox?.() ??
      new ImapFlowMailbox({
        host: deps.env.FORWARDING_IMAP_HOST!,
        port: deps.env.FORWARDING_IMAP_PORT,
        user: deps.env.FORWARDING_IMAP_USER!,
        password: deps.env.FORWARDING_IMAP_PASSWORD!,
      });
    try {
      const more = await readInbox(deps, mailbox, account);
      if (more) await deps.send(FORWARDING_JOB, {});
      // B280: while a demo inbox is open, the mailbox is read again in a few seconds. The queue is
      // stately, so this folds into any run already waiting: still one reader at a time.
      else if (await forwardingRepo.anyDemoInboxOpen(deps.system(), deps.clock.now()))
        await deps.send(FORWARDING_JOB, {}, { startAfterSeconds: DEMO_INBOX_POLL_SECONDS });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await forwardingRepo.saveMailboxError(deps.system(), account, message, deps.clock.now());
      deps.log.error({ event: 'forwarding.sync_failed', err: error });
      throw error;
    } finally {
      await mailbox.close().catch(() => undefined);
    }
  };
}

type Conn = Awaited<ReturnType<typeof forwardingRepo.activeForwardingConnections>>[number];

async function readInbox(
  deps: ForwardingDeps,
  mailbox: ForwardingMailbox,
  account: string,
): Promise<boolean> {
  const system = deps.system();
  const state = await forwardingRepo.getMailboxState(system, account);
  const { uidValidity } = await mailbox.open();
  // A new UIDVALIDITY means the old UIDs name other messages: read the whole INBOX again. Messages
  // already stored are recognised by their Message-ID, so nothing is stored twice.
  let lastUid = state?.uidValidity === uidValidity ? state.lastUid : 0;
  if (state?.uidValidity && state.uidValidity !== uidValidity)
    deps.log.warn({ event: 'forwarding.uidvalidity_changed', before: state.uidValidity, after: uidValidity });
  const refs = await mailbox.listAfter(lastUid);
  const conns = await forwardingRepo.activeForwardingConnections(system);
  const aliases = new Map(conns.map((c) => [c.address, c.tenantId]));
  const demoInboxes = conns.some((c) => c.isDemo)
    ? await forwardingRepo.allDemoInboxes(system)
    : new Map<string, DemoInboxState>();
  const batches = new Map<string, { tenantId: string; ids: string[]; traceId: string }>();
  for (const ref of refs.slice(0, BATCH)) {
    let folder: 'Processed' | 'Rejected' | null;
    try {
      folder = await handleOne(deps, {
        mailbox,
        account,
        uidValidity,
        ref,
        conns,
        aliases,
        demoInboxes,
        batches,
      });
    } catch (error) {
      if (error instanceof MailboxUnavailable) throw error;
      // One message that always fails (a storage or database error on its content) must not stop every
      // client's intake: retried on the next runs, then moved to Rejected with the reason.
      const attempts = await forwardingRepo.noteMessageFailure(system, account, ref.uid, deps.clock.now());
      if (attempts < MAX_MESSAGE_ATTEMPTS) throw error;
      const message = error instanceof Error ? error.message : String(error);
      folder = await rejected(deps, {
        account,
        uidValidity,
        uid: ref.uid,
        reason: 'unreadable',
        detail: `It failed ${attempts} times: ${message}`,
      });
    }
    if (folder) await mailbox.moveTo(ref.uid, folder);
    lastUid = ref.uid;
    // After every message: a restart resumes at the next one.
    await forwardingRepo.saveMailboxState(system, account, {
      uidValidity,
      lastUid,
      at: deps.clock.now(),
      error: null,
    });
  }
  if (refs.length === 0)
    await forwardingRepo.saveMailboxState(system, account, {
      uidValidity,
      lastUid,
      at: deps.clock.now(),
      error: null,
    });
  for (const b of batches.values()) {
    await deps.send(
      BATCH_JOB,
      { messageIds: b.ids, tenantId: b.tenantId, traceId: b.traceId },
      { startAfterSeconds: 90 },
    );
  }
  deps.log.info({
    event: 'forwarding.synced',
    read: Math.min(refs.length, BATCH),
    more: refs.length > BATCH,
  });
  return refs.length > BATCH;
}

async function handleOne(
  deps: ForwardingDeps,
  input: {
    mailbox: ForwardingMailbox;
    account: string;
    uidValidity: string;
    ref: { uid: number; sizeBytes: number };
    conns: Conn[];
    aliases: Map<string, string>;
    demoInboxes: Map<string, DemoInboxState>;
    batches: Map<string, { tenantId: string; ids: string[]; traceId: string }>;
  },
): Promise<'Processed' | 'Rejected' | null> {
  const { ref } = input;
  const reject = (
    reason: RejectReason,
    extra: {
      from?: string | null;
      subject?: string | null;
      alias?: string | null;
      detail?: string | null;
      tenantId?: string | null;
    } = {},
  ) =>
    rejected(deps, {
      account: input.account,
      uidValidity: input.uidValidity,
      uid: ref.uid,
      reason,
      ...extra,
    });

  if (ref.sizeBytes > MAX_FORWARD_BYTES) return reject('too_large');
  let raw: Uint8Array | null;
  try {
    raw = await input.mailbox.fetchRaw(ref.uid);
  } catch (error) {
    throw new MailboxUnavailable(error instanceof Error ? error.message : String(error));
  }
  // Moved or removed by someone in webmail since it was listed: nothing to do.
  if (!raw) return null;
  let parsed: Awaited<ReturnType<typeof parseForward>>;
  try {
    parsed = await parseForward(
      raw,
      { uidValidity: input.uidValidity, uid: ref.uid },
      { authServId: deps.env.FORWARDING_AUTHSERV_ID ?? SPACEMAIL_AUTHSERV_ID },
    );
  } catch (error) {
    return reject('unreadable', { detail: error instanceof Error ? error.message : String(error) });
  }
  const { envelope } = parsed;
  const meta = { from: envelope.forwarder.address, subject: envelope.subject };

  const route = routeForward(envelope.recipients, input.aliases);
  if (route.kind === 'none') return reject('no_alias', meta);
  if (route.kind === 'several') {
    const names = input.conns.filter((c) => route.tenantIds.includes(c.tenantId)).map((c) => c.address);
    return reject('several_tenants', { ...meta, detail: names.join(', ') });
  }
  const conn = input.conns.find((c) => c.address === route.alias)!;
  const withAlias = { ...meta, alias: conn.address, tenantId: conn.tenantId };

  // B280: a demo company also takes the operator's extra senders, and guests while its inbox is open.
  const inbox = conn.isDemo ? (input.demoInboxes.get(conn.address) ?? null) : null;
  const decision = demoSenderDecision(envelope.forwarder.address, {
    allowlist: conn,
    isDemo: conn.isDemo,
    inbox,
    now: deps.clock.now(),
  });
  if (decision.kind === 'refused') return reject(decision.reason, withAlias);
  const verdict = authVerdict(envelope.authenticationResults, emailDomain(envelope.forwarder.address));
  // B120: only a positive, aligned pass is accepted; a missing header is refused, never assumed fine.
  if (verdict.kind === 'fail') return reject('auth_failed', { ...withAlias, detail: verdict.reason });
  if (verdict.kind === 'missing') return reject('auth_missing', { ...withAlias, detail: verdict.reason });

  const forwarder = envelope.forwarder.address?.toLowerCase() ?? null;
  const traceId = newTraceId();
  const scope = forTenant(deps.db, systemContext(conn.tenantId, traceId, 'operations_coordinator'));
  const now = deps.clock.now();
  const known = await inboxRepo.existingMessage(scope, conn.connectionId, parsed.outer.externalId);
  if (
    !known &&
    (await forwardingRepo.forwardedSince(scope, conn.connectionId, new Date(now.getTime() - 86_400_000))) >=
      DAILY_FORWARD_LIMIT
  )
    return reject('rate_limited', withAlias);
  // B282 review: one guest at most DEMO_GUEST_PER_SENDER_HOURLY an hour, whatever the address's cap.
  if (
    !known &&
    decision.kind === 'guest' &&
    forwarder &&
    (await forwardingRepo.fromSenderLastHour(scope, {
      connectionId: conn.connectionId,
      address: forwarder,
    })) >= DEMO_GUEST_PER_SENDER_HOURLY
  )
    return reject('guest_limit', {
      ...withAlias,
      detail: `${forwarder} already sent ${DEMO_GUEST_PER_SENDER_HOURLY} this hour`,
    });

  // A guest's own forward of a forward is unwrapped like a client's staff member's.
  const { email, kind } = await unwrapForwarded(
    parsed.outer,
    (a) =>
      senderAllowed(a, conn) ||
      // The operator's extra senders are the demo's own people too (B282 review).
      (inbox !== null &&
        senderAllowed(a, {
          allowedSenderAddresses: inbox.extraAddresses,
          allowedSenderDomains: inbox.extraDomains,
        })) ||
      (decision.kind !== 'allowed' && a.toLowerCase() === forwarder),
  );
  const businessNow = await tenantsRepo.businessNow(scope, now, deps.env.APP_NOW);
  // B280: a demo company's clock runs ahead of or behind real time (09 §1.3). The email's real time moves
  // by the same gap, so an email sent "now" reads "now" (and "Today") on the demo whatever its clock says.
  if (conn.isDemo)
    email.receivedAt = new Date(email.receivedAt.getTime() + (businessNow.getTime() - now.getTime()));
  // Never in the tenant's future.
  if (email.receivedAt > businessNow) email.receivedAt = businessNow;
  // B280: written straight to a demo address, not forwarded: the sender is the customer, to be reviewed.
  if (conn.isDemo && kind === 'none' && !email.notes?.length)
    email.notes = [
      `Sent straight to ${conn.address}, not forwarded: ${email.from.address ?? 'the sender'} is treated as a new customer to review.`,
    ];

  const stored = known
    ? { id: known.id, created: false, duplicate: known.ignoredReason === 'duplicate', status: known.status }
    : await ingestEmail(
        { scope, storage: deps.storage },
        { connectionId: conn.connectionId, mailboxId: null },
        email,
      );
  if (stored.created) {
    const by = envelope.forwarder.name ?? envelope.forwarder.address ?? 'someone';
    await forwardingRepo.auditForwarded(scope, {
      messageId: stored.id,
      forwardedBy: by,
      alias: conn.address,
    });
    await forwardingRepo.markReceived(scope, conn.connectionId, now);
    if (decision.kind === 'guest' && inbox) {
      await forwardingRepo.noteGuestArrival(deps.system(), conn.address, now);
      // The same run's next message counts this one too.
      inbox.guestArrivals = [...inbox.guestArrivals, now];
    }
    if (!stored.duplicate) {
      const b = input.batches.get(conn.tenantId) ?? { tenantId: conn.tenantId, ids: [], traceId };
      b.ids.push(stored.id);
      input.batches.set(conn.tenantId, b);
    }
  }
  if (stored.status === 'new') await queueProcessing(deps, stored.id, conn.tenantId, traceId);
  deps.log.info({
    event: 'forwarding.stored',
    uid: ref.uid,
    unwrapped: kind,
    created: stored.created,
    sender: decision.kind === 'allowed' ? decision.via : decision.kind,
  });
  return 'Processed';
}

async function rejected(
  deps: ForwardingDeps,
  r: {
    account: string;
    uidValidity: string;
    uid: number;
    reason: RejectReason;
    from?: string | null;
    subject?: string | null;
    alias?: string | null;
    detail?: string | null;
    /** The alias's tenant, once known: no operator email for a demo company or one being deleted. */
    tenantId?: string | null;
  },
): Promise<'Rejected'> {
  const first = await forwardingRepo.recordRejection(deps.system(), {
    account: r.account,
    uid: r.uid,
    uidValidity: r.uidValidity,
    reason: r.reason,
    detail: r.detail ?? null,
    fromAddress: r.from ?? null,
    subject: r.subject ?? null,
    alias: r.alias ?? null,
  });
  deps.log.warn({ event: 'forwarding.rejected', reason: r.reason, uid: r.uid, alias: r.alias ?? null });
  // Once per message; a client over its daily limit is told about once a day, not once per email.
  const alert =
    first &&
    ((r.reason !== 'rate_limited' && r.reason !== 'guest_limit') ||
      (await forwardingRepo.rejectionsSince(deps.system(), {
        alias: r.alias ?? '',
        reason: r.reason,
        since: new Date(deps.clock.now().getTime() - 86_400_000),
      })) <= 1);
  if (alert) {
    try {
      await deps.notifier.notify({
        tenantId: r.tenantId ?? null,
        recipients: [{ operatorAlert: true }],
        channels: ['in_app', 'email'],
        kind: 'system',
        title: 'A forwarded email was rejected',
        body: `Moved to Rejected because ${REASON_TEXT[r.reason]}. From ${r.from ?? 'unknown'}${r.alias ? ` to ${r.alias}` : ''}${r.subject ? `: “${r.subject}”` : ''}.${r.detail ? ` ${r.detail}` : ''}`,
        link: '/ops',
        traceId: newTraceId(),
      });
    } catch (error) {
      deps.log.warn({ event: 'forwarding.notify_failed', err: error });
    }
  }
  return 'Rejected';
}
