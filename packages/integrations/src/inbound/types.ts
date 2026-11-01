import type { Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';

// Inbound mail (04 §8 EmailAdapter, read side): what a mailbox reader returns, the same for Microsoft
// Graph, Gmail and the demo inbox, so ingestion and the Operations Coordinator never know the provider.

export interface InboundAttachment {
  /** The provider's attachment id, to fetch the bytes when they are not inline in the listing. */
  id: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  isInline: boolean;
  contentId: string | null;
  bytes: Uint8Array | null;
}

export interface InboundEmail {
  externalId: string;
  internetMessageId: string | null;
  /** Graph conversationId / Gmail threadId. */
  threadExternalId: string | null;
  from: { address: string | null; name: string | null };
  to: string[];
  cc: string[];
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  receivedAt: Date;
  headers: Record<string, string>;
  attachments: InboundAttachment[];
  /** The provider's raw message (MIME or JSON), kept in storage for audits and re-processing. */
  raw: { contentType: string; extension: 'eml' | 'json'; bytes: Uint8Array } | null;
  /** Forwarding intake (B102): the client's staff member who forwarded it; `from` is the original sender. */
  forwardedBy?: { address: string; name: string | null } | null;
  /** An inline forward's own Message-ID (the original gets one made from its content): replies thread on it. */
  forwardMessageId?: string | null;
  /** What ingestion should note on the message (an unwrapping that failed, a .msg nobody can open). */
  notes?: string[];
}

export interface MailboxPage {
  messages: InboundEmail[];
  /** Stored only after the page is committed (02 §3.1 step 1). */
  nextCursor: string;
  /** More pages are waiting: the job runs again at once. */
  more: boolean;
}

export interface MailboxReader {
  readonly adapter: string;
  /**
   * What is new since the cursor. Without a cursor (first sync, expired cursor), `since` bounds how far
   * back to read (B52): never the whole mailbox.
   */
  listNewMessages(
    cursor: string | null,
    options?: { since?: Date },
  ): Promise<Result<MailboxPage, IntegrationError>>;
  getAttachment(
    messageExternalId: string,
    attachmentId: string,
  ): Promise<Result<Uint8Array, IntegrationError>>;
  /**
   * Past mail of one folder received on or after `since`, newest first, a bounded page at a time (M14
   * history import). `cursor` is the provider's next page from the previous call (null to start); the page's
   * `nextCursor` is the next one and `more` says whether one is left. Readers that cannot list history
   * leave it out (the upload path then serves).
   */
  listHistory?(
    folder: 'inbox' | 'sent',
    cursor: string | null,
    options: { since: Date; before?: Date },
  ): Promise<Result<MailboxPage, IntegrationError>>;
}

/** The headers the rules read (02 §3.1 steps 2 and 4); everything else stays in the raw message. */
export const KEPT_HEADERS = [
  'message-id',
  'in-reply-to',
  'references',
  'auto-submitted',
  'x-autoreply',
  'x-autorespond',
  'precedence',
  'list-unsubscribe',
  // Set on every email Marsa sends: a copy arriving in a synced mailbox is Marsa's own (02 §3.1 rule 2).
  'x-marsa-approval-id',
] as const;

export function keptHeaders(all: Array<{ name: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of all) {
    const name = h.name.toLowerCase();
    if ((KEPT_HEADERS as readonly string[]).includes(name) && out[name] === undefined) {
      out[name] = h.value.slice(0, 2000);
    }
  }
  return out;
}
