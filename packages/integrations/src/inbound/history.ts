import { createHash } from 'node:crypto';
import { historyDirection } from '@marsa/core/rate-memory';
import { err, ok, type Result } from '@marsa/core/result';
import { inboxRepo } from '@marsa/db';
import {
  readArchivePage,
  type ArchiveError,
  type ArchiveIssue,
  type ArchiveKind,
  type ArchiveFolder,
} from './archive';
import { unwrapForwarded } from './forwarded';
import { ingestEmail, type IngestDeps } from './ingest';
import { parseMime } from './mime';
import type { InboundEmail } from './types';

// Past emails into storage (M14), from a mailbox backfill or an uploaded export: the same ingestion as live
// mail (attachment rules, size caps, 25 attachments, B122), stored as `history` or `upload` with the
// direction its folder or sender gives. A colleague's forward is unwrapped to the outside sender, as the
// forwarding intake does. Nothing here queues crew work: the caller queues `rates.observe` only.

export interface OwnAddresses {
  addresses: ReadonlySet<string>;
  domains: ReadonlySet<string>;
}

export interface HistoryTarget {
  connectionId: string;
  mailboxId: string | null;
  importId: string;
  source: 'history' | 'upload';
}

/** Uploaded files are not authenticated: whoever made the export could have edited a sender. */
export const UPLOAD_NOTE = 'Imported from a file of past emails: the sender is not verified';

const FORWARD_SUBJECT = /^\s*(fwd?|tr|wg|إعادة توجيه)\s*:/i;

export async function storeHistoryEmail(
  deps: IngestDeps,
  target: HistoryTarget,
  email: InboundEmail,
  folder: ArchiveFolder,
  own: OwnAddresses,
): Promise<inboxRepo.StoredMessage> {
  const known = await inboxRepo.existingMessage(deps.scope, target.connectionId, email.externalId);
  if (known)
    return {
      id: known.id,
      created: false,
      duplicate: known.ignoredReason === 'duplicate',
      status: known.status,
    };
  const isOwn = (address: string) => {
    const a = address.toLowerCase();
    return own.addresses.has(a) || own.domains.has(a.split('@')[1] ?? '');
  };
  let direction = historyDirection({
    folder,
    fromAddress: email.from.address,
    ownAddresses: own.addresses,
    ownDomains: own.domains,
    subject: email.subject,
  });
  let stored = email;
  // A colleague's forward of a customer's request: received mail, or (no folder known) sent only to colleagues.
  const internal =
    direction === 'inbound' ||
    (folder === null && email.to.length > 0 && [...email.to, ...email.cc].every(isOwn));
  if (
    internal &&
    email.from.address &&
    isOwn(email.from.address) &&
    FORWARD_SUBJECT.test(email.subject ?? '')
  ) {
    const unwrapped = await unwrapForwarded(email, isOwn);
    if (unwrapped.kind !== 'none') {
      stored = unwrapped.email;
      direction = 'inbound';
    }
  }
  // An uploaded file is not authenticated: the email page says so from `source = 'upload'` (UPLOAD_NOTE).
  const notes = stored.notes ?? [];
  return ingestEmail(
    deps,
    {
      connectionId: target.connectionId,
      mailboxId: target.mailboxId,
      history: { source: target.source, direction, importId: target.importId },
    },
    { ...stored, notes },
  );
}

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

export interface ArchivePageResult {
  stored: inboxRepo.StoredMessage[];
  read: number;
  issues: ArchiveIssue[];
  next: number | null;
  total: number;
}

/**
 * One page of an uploaded export. Each email's id is its Message-ID (or its bytes) hashed, so the same
 * email uploaded twice, or in two files, is stored once.
 */
export async function importArchivePage(
  deps: IngestDeps,
  input: {
    target: HistoryTarget;
    bytes: Uint8Array;
    kind: ArchiveKind;
    from: number;
    limit: number;
    own: OwnAddresses;
  },
): Promise<Result<ArchivePageResult, ArchiveError>> {
  const page = readArchivePage(input.bytes, input.kind, { from: input.from, limit: input.limit });
  if (!page.ok) return err(page.error);
  const stored: inboxRepo.StoredMessage[] = [];
  const issues = [...page.value.issues];
  for (const entry of page.value.entries) {
    try {
      const parsed = await parseMime(entry.bytes, { externalId: 'pending', threadExternalId: null });
      if (!parsed.from.address && !parsed.subject && !parsed.bodyText) {
        issues.push({ path: entry.path, message: 'Not an email: skipped' });
        continue;
      }
      const externalId = `upload:${sha(parsed.internetMessageId?.toLowerCase() ?? entry.bytes).slice(0, 40)}`;
      stored.push(
        await storeHistoryEmail(deps, input.target, { ...parsed, externalId }, entry.folder, input.own),
      );
    } catch (e) {
      issues.push({
        path: entry.path,
        message: `The email could not be read: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300),
      });
    }
  }
  return ok({
    stored,
    read: page.value.entries.length + page.value.issues.length,
    issues,
    next: page.value.next,
    total: page.value.total,
  });
}
