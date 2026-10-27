import { simpleParser, type AddressObject } from 'mailparser';
import type { InboundAttachment, InboundEmail } from './types';
import { keptHeaders } from './types';

// RFC 5322 messages (Gmail raw messages, .eml files attached to an email) into the common shape.

function addresses(value: AddressObject | AddressObject[] | undefined): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.flatMap((a) => a.value.map((v) => v.address?.toLowerCase()).filter((x): x is string => !!x));
}

export async function parseMime(
  bytes: Uint8Array,
  ids: { externalId: string; threadExternalId: string | null },
): Promise<InboundEmail> {
  return (await parseMimeWithHeaders(bytes, ids)).email;
}

/** The message and every header line in order (the forwarding reader reads Delivered-To, Authentication-Results). */
export async function parseMimeWithHeaders(
  bytes: Uint8Array,
  ids: { externalId: string; threadExternalId: string | null },
): Promise<{ email: InboundEmail; headerList: Array<{ name: string; value: string }> }> {
  const mail = await simpleParser(Buffer.from(bytes), { skipImageLinks: true, skipTextToHtml: true });
  const from = mail.from?.value[0];
  const headerList = mail.headerLines.map((h) => ({
    name: h.key,
    value: h.line.slice(h.line.indexOf(':') + 1).trim(),
  }));
  const attachments: InboundAttachment[] = mail.attachments.map((a) => ({
    id: null,
    filename: a.filename ?? 'attachment',
    contentType: a.contentType || 'application/octet-stream',
    sizeBytes: a.size,
    isInline: a.contentDisposition === 'inline' || Boolean(a.related),
    contentId: a.cid ?? null,
    bytes: new Uint8Array(a.content),
  }));
  const email: InboundEmail = {
    externalId: ids.externalId,
    internetMessageId: mail.messageId ?? null,
    threadExternalId: ids.threadExternalId,
    from: { address: from?.address?.toLowerCase() ?? null, name: from?.name || null },
    to: addresses(mail.to),
    cc: addresses(mail.cc),
    subject: mail.subject ?? null,
    bodyText: mail.text ?? null,
    bodyHtml: typeof mail.html === 'string' ? mail.html : null,
    receivedAt: mail.date ?? new Date(0),
    headers: keptHeaders(headerList),
    attachments,
    raw: { contentType: 'message/rfc822', extension: 'eml', bytes },
  };
  return { email, headerList };
}
