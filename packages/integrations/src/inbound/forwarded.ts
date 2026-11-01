import { createHash } from 'node:crypto';
import {
  isReplySubject,
  parseForwardDate,
  stripForwardPrefixes,
  trustedAuthHeaders,
  unwrapForwardChain,
  type RecipientHeader,
} from '@marsa/core/forwarding';
import { isNoiseAttachment } from '@marsa/core/inbound';
import { parseMime, parseMimeWithHeaders } from './mime';
import { htmlToText } from './sanitize';
import type { InboundAttachment, InboundEmail } from './types';

// A message read from the shared forwarding mailbox (B102): its envelope (who it was delivered to, the
// receiving server's authentication verdict) and the original email recovered from inside the forward.
// The original's sender, subject and date become the message's; the staff member who forwarded it is
// kept as `forwardedBy`. When nothing can be unwrapped the forward is kept as it is: never dropped.

export interface ForwardEnvelope {
  recipients: Record<RecipientHeader, string[]>;
  /** The Authentication-Results headers our receiving server added (`trustedAuthHeaders`). */
  authenticationResults: string[];
  forwarder: { address: string | null; name: string | null };
  messageId: string | null;
  subject: string | null;
}

export interface ParsedForward {
  envelope: ForwardEnvelope;
  /** The forward as received, staff member as sender. */
  outer: InboundEmail;
}

const unfold = (v: string) => v.replace(/\r?\n[ \t]+/g, ' ').trim();

/** A stable id for the message: its Message-ID survives a UIDVALIDITY change; the UID is the fallback. */
export function forwardExternalId(messageId: string | null, uidValidity: string, uid: number): string {
  return messageId
    ? `fwd:${createHash('sha256').update(messageId.trim().toLowerCase()).digest('hex').slice(0, 40)}`
    : `fwd:uid:${uidValidity}:${uid}`;
}

export async function parseForward(
  bytes: Uint8Array,
  ids: { uidValidity: string; uid: number },
  options: { authServId?: string | null } = {},
): Promise<ParsedForward> {
  const { email, headerList } = await parseMimeWithHeaders(bytes, {
    externalId: 'pending',
    threadExternalId: null,
  });
  const all = (name: string) =>
    headerList.filter((h) => h.name.toLowerCase() === name).map((h) => unfold(h.value));
  const recipients: Record<RecipientHeader, string[]> = {
    'delivered-to': all('delivered-to'),
    'x-original-to': all('x-original-to'),
    to: email.to,
    cc: email.cc,
  };
  return {
    envelope: {
      recipients,
      authenticationResults: trustedAuthHeaders(all('authentication-results'), options.authServId),
      forwarder: email.from,
      messageId: email.internetMessageId,
      subject: email.subject,
    },
    outer: { ...email, externalId: forwardExternalId(email.internetMessageId, ids.uidValidity, ids.uid) },
  };
}

const isMsg = (a: InboundAttachment) =>
  a.filename.toLowerCase().endsWith('.msg') || a.contentType.toLowerCase() === 'application/vnd.ms-outlook';
const isEml = (a: InboundAttachment) =>
  a.filename.toLowerCase().endsWith('.eml') || a.contentType.toLowerCase() === 'message/rfc822';

export const MSG_NOTE =
  'An Outlook .msg attachment cannot be opened by Marsa yet: a person needs to read it. Forwarding the email inline, or as an .eml, lets Marsa read it.';
export const NOT_UNWRAPPED_NOTE =
  'The original email could not be found inside this forward: it is filed with the person who forwarded it as the sender.';

export type UnwrapKind = 'inline' | 'attachment' | 'none';

/** The same original, whoever forwards it and whatever they write above it, gives the same id. */
function inlineOriginalId(from: string | null, dateText: string | null, body: string): string {
  const normalised = body
    .replace(/^>+\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const hash = createHash('sha256')
    .update(`${(from ?? '').toLowerCase()}\n${(dateText ?? '').trim()}\n${normalised}`)
    .digest('hex')
    .slice(0, 32);
  return `<fwd-${hash}@forward.marsa>`;
}

/**
 * The email as Marsa stores it: the original behind the forward when it can be read, the forward as it
 * is otherwise. `isInternal` says whether an address is one of the client's own people, so a forward of
 * a colleague's forward is unwrapped down to the outside sender.
 */
export async function unwrapForwarded(
  outer: InboundEmail,
  isInternal: (address: string) => boolean,
): Promise<{ email: InboundEmail; kind: UnwrapKind }> {
  const forwardedBy = outer.from.address ? { address: outer.from.address, name: outer.from.name } : null;
  const text = outer.bodyText ?? htmlToText(outer.bodyHtml) ?? '';
  const joined = (note: string, body: string) => (note ? `${note}\n\n${body}` : body).trim();

  // A staff member's reply that copies the alias ("RE: …") quotes the customer below it: it is their own
  // email, not a forward of the customer's.
  const inline = isReplySubject(outer.subject) ? null : unwrapForwardChain(text, isInternal);
  if (inline) {
    const date = parseForwardDate(inline.dateText, outer.receivedAt);
    return {
      kind: 'inline',
      email: {
        ...outer,
        // An inline forward has no Message-ID of the original: one made from the original's sender, date
        // and text, so a second person forwarding the same request stores nothing new (no second quote).
        internetMessageId: inlineOriginalId(inline.from.address, inline.dateText, inline.body),
        forwardMessageId: outer.internetMessageId,
        from: inline.from,
        subject: inline.subject ?? stripForwardPrefixes(outer.subject),
        bodyText: joined(inline.note, inline.body),
        receivedAt: date ?? outer.receivedAt,
        forwardedBy,
        notes: outer.attachments.some(isMsg) ? [MSG_NOTE] : [],
      },
    };
  }

  // Forwarded as an attachment: one attached email is the original; several stay attachments.
  const attached = outer.attachments.filter(isEml);
  if (attached.length === 1 && attached[0]!.bytes) {
    try {
      const inner = await parseMime(attached[0]!.bytes, {
        externalId: outer.externalId,
        threadExternalId: null,
      });
      if (inner.from.address) {
        const others = outer.attachments.filter((a) => a !== attached[0]);
        const innerText = inner.bodyText ?? htmlToText(inner.bodyHtml) ?? '';
        return {
          kind: 'attachment',
          email: {
            ...outer,
            internetMessageId: inner.internetMessageId ?? outer.internetMessageId,
            from: inner.from,
            subject: inner.subject ?? stripForwardPrefixes(outer.subject),
            // mailparser already reads an attached email's text into the outer text: not added twice.
            bodyText:
              !innerText.trim() || text.includes(innerText.trim())
                ? text.trim()
                : joined(text.trim(), innerText),
            bodyHtml: inner.bodyHtml ?? outer.bodyHtml,
            receivedAt:
              inner.receivedAt.getTime() > 0 && inner.receivedAt <= outer.receivedAt
                ? inner.receivedAt
                : outer.receivedAt,
            // The forward's own headers only (B121): the original's author wrote its In-Reply-To,
            // References and X-Marsa-Approval-Id, so they could thread it onto a quote or make it look
            // like Marsa's own copy (dropped). An inline forward keeps the outer headers too.
            headers: outer.headers,
            // …and its attachments into the outer list: each file once.
            attachments: [
              ...others,
              ...inner.attachments.filter(
                (a) =>
                  !isNoiseAttachment(a) &&
                  !others.some((o) => o.filename === a.filename && o.sizeBytes === a.sizeBytes),
              ),
            ],
            forwardedBy,
            notes: [...others, ...inner.attachments].some(isMsg) ? [MSG_NOTE] : [],
          },
        };
      }
    } catch {
      // A damaged attached email: kept as a file below, the forward as it is.
    }
  }

  // Kept as received: the person who sent it is the sender (classification and linking read the body).
  // Only a message that says it is a forward gets the note; a staff member's own email is just an email.
  const saysForward = /^\s*(fwd?|tr|wg|إعادة توجيه)\s*:/i.test(outer.subject ?? '');
  return {
    kind: 'none',
    email: {
      ...outer,
      forwardedBy: null,
      notes: [
        ...(saysForward ? [NOT_UNWRAPPED_NOTE] : []),
        ...(outer.attachments.some(isMsg) ? [MSG_NOTE] : []),
      ],
    },
  };
}
