import { createHash } from 'node:crypto';
import { attachmentHandling, isNoiseAttachment } from '@marsa/core/inbound';
import { threadRootOf } from '@marsa/core/rate-memory';
import { inboxRepo, type TenantDb } from '@marsa/db';
import type { FileStorage } from '../storage/types';
import { parseMime } from './mime';
import { htmlToText, sanitizeEmailHtml } from './sanitize';
import type { InboundAttachment, InboundEmail, MailboxReader } from './types';

// Storing one inbound email (02 §3.1 step 1), the same for every provider: the raw message and the real
// attachments go to storage under keys derived from the message, so a retried sync writes the same
// keys; then the message and its files are stored once in one transaction. Signature logos, small
// inline images and calendar invites are skipped; an attached .eml is unpacked once (edge case 10).

/** The text kept in the database; the AI reads only the first 8,000 characters anyway (edge case 8). */
const MAX_BODY_CHARS = 1_000_000;

/**
 * Files stored from one email (B122). Each becomes a document to read, so a message with thousands of
 * tiny files would flood storage and the AI; past this a person opens the raw message, which is kept.
 */
export const MAX_ATTACHMENTS_PER_MESSAGE = 25;

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

export interface IngestDeps {
  scope: TenantDb;
  storage: FileStorage;
  /** Fetches attachment bytes the listing did not include. */
  reader?: MailboxReader;
}

export interface IngestTarget {
  connectionId: string;
  mailboxId: string | null;
  channel?: 'email' | 'whatsapp';
  /** A past email (M14): stored for rate memory only, never handed to the crew. */
  history?: { source: 'history' | 'upload'; direction: 'inbound' | 'outbound'; importId: string };
}

export async function ingestEmail(
  deps: IngestDeps,
  target: IngestTarget,
  email: InboundEmail,
): Promise<inboxRepo.StoredMessage> {
  const folder = `tenants/${deps.scope.tenantId}/mail/${sha256(`${target.connectionId}:${email.externalId}`).slice(0, 32)}`;
  let bodyText = email.bodyText ?? htmlToText(email.bodyHtml);
  const attachments: InboundAttachment[] = [];
  // One attachment that cannot be downloaded never blocks the email, nor the mailbox behind it (B52).
  const notes: string[] = [...(email.notes ?? [])];
  const fetchBytes = async (a: InboundAttachment) => {
    try {
      return await bytesOf(deps, email, a);
    } catch (e) {
      notes.push(
        `${a.filename} could not be downloaded: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300),
      );
      return null;
    }
  };
  for (const a of email.attachments) {
    const handling = attachmentHandling({ filename: a.filename, contentType: a.contentType });
    if (handling === 'skip' || isNoiseAttachment(a)) continue;
    if (handling === 'unpack') {
      const bytes = await fetchBytes(a);
      if (!bytes) continue;
      try {
        const inner = await parseMime(bytes, {
          externalId: `${email.externalId}#eml`,
          threadExternalId: null,
        });
        const innerText = inner.bodyText ?? htmlToText(inner.bodyHtml) ?? '';
        bodyText =
          `${bodyText ?? ''}\n\n--- Attached email: ${inner.subject ?? '(no subject)'} ---\n${innerText}`.trim();
        // Once: an .eml inside the attached email is kept as a file, not unpacked again.
        attachments.push(...inner.attachments.filter((x) => !isNoiseAttachment(x)));
      } catch {
        attachments.push({ ...a, bytes });
      }
      continue;
    }
    attachments.push(a);
  }

  const extra = attachments.length - MAX_ATTACHMENTS_PER_MESSAGE;
  if (extra > 0) {
    attachments.length = MAX_ATTACHMENTS_PER_MESSAGE;
    notes.push(
      `${extra} more attachment${extra === 1 ? ' was' : 's were'} not read: Marsa reads up to ${MAX_ATTACHMENTS_PER_MESSAGE} per email. A person needs to open the original email.`,
    );
  }

  const stored: inboxRepo.StoredAttachment[] = [];
  for (const [index, a] of attachments.entries()) {
    const bytes = await fetchBytes(a);
    if (!bytes) continue;
    const hash = sha256(bytes);
    const storageKey = `${folder}/${index}-${hash.slice(0, 16)}`;
    await deps.storage.put(storageKey, bytes, a.contentType);
    stored.push({
      storageKey,
      filename: a.filename.slice(0, 255) || 'attachment',
      mimeType: a.contentType,
      sizeBytes: bytes.byteLength,
      sha256: hash,
    });
  }

  let rawStorageKey: string | null = null;
  if (email.raw) {
    rawStorageKey = `${folder}/raw.${email.raw.extension}`;
    await deps.storage.put(rawStorageKey, email.raw.bytes, email.raw.contentType);
  }

  return inboxRepo.storeInbound(
    deps.scope,
    {
      connectionId: target.connectionId,
      mailboxId: target.mailboxId,
      channel: target.channel ?? 'email',
      externalId: email.externalId,
      internetMessageId: email.internetMessageId,
      threadExternalId: email.threadExternalId,
      fromAddress: email.from.address?.toLowerCase() ?? null,
      fromName: email.from.name,
      to: email.to,
      cc: email.cc,
      subject: email.subject?.slice(0, 1000) ?? null,
      bodyText: bodyText ? bodyText.slice(0, MAX_BODY_CHARS) : null,
      bodyHtmlSanitized: sanitizeEmailHtml(email.bodyHtml)?.slice(0, MAX_BODY_CHARS) ?? null,
      receivedAt: email.receivedAt,
      headers: email.headers,
      rawStorageKey,
      ingestNotes: notes,
      forwardedByAddress: email.forwardedBy?.address.toLowerCase() ?? null,
      forwardedByName: email.forwardedBy?.name ?? null,
      ...(target.history
        ? {
            source: target.history.source,
            direction: target.history.direction,
            importId: target.history.importId,
            // Past emails are threaded by their headers: a sent quote finds the request it answers.
            threadId: threadRootOf({
              references: email.headers['references'],
              inReplyTo: email.headers['in-reply-to'],
              // A reply answers the forward it was written to, not the id made for its original.
              messageId: email.forwardMessageId ?? email.internetMessageId,
            }),
          }
        : {}),
    },
    stored,
  );
}

async function bytesOf(
  deps: IngestDeps,
  email: InboundEmail,
  a: InboundAttachment,
): Promise<Uint8Array | null> {
  if (a.bytes) return a.bytes;
  if (!a.id || !deps.reader) return null;
  const r = await deps.reader.getAttachment(email.externalId, a.id);
  if (!r.ok) throw new Error(`Attachment ${a.filename}: ${r.error.message}`);
  return r.value;
}
