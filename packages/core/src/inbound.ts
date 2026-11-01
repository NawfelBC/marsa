// Deterministic rules for inbound email (02 §3.1 steps 1–3): which messages are ignored, which
// attachments are noise, and how a sender is identified. Pure: the Operations Coordinator applies them
// before any AI call.

import type { MessageClassification } from './enums';

/** Free-mail providers: a domain match never identifies an organization (edge case 7). */
export const FREE_MAIL_DOMAINS = [
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'gmx.com',
  'proton.me',
  'protonmail.com',
  'zoho.com',
  'mail.com',
  'yandex.com',
  'qq.com',
  '163.com',
  '126.com',
] as const;

export function emailDomain(address: string | null | undefined): string | null {
  const at = address?.lastIndexOf('@') ?? -1;
  if (!address || at < 0) return null;
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase();
  return domain.includes('.') ? domain : null;
}

export function isFreeMailDomain(domain: string | null, extra: string[] = []): boolean {
  if (!domain) return false;
  const list = new Set<string>([...FREE_MAIL_DOMAINS, ...extra.map((d) => d.toLowerCase())]);
  // Regional variants: yahoo.co.uk, hotmail.fr, outlook.sa.
  return list.has(domain) || /^(yahoo|hotmail|outlook|live)\.[a-z.]{2,6}$/.test(domain);
}

/**
 * One of the client's own people: a user's exact address, or an address on a user's company domain (a
 * colleague who is not a Marsa user). Free-mail domains name no company, so only exact addresses count.
 */
export function isOwnPeople(address: string | null | undefined, userEmails: readonly string[]): boolean {
  const a = address?.trim().toLowerCase();
  if (!a) return false;
  const emails = userEmails.map((e) => e.trim().toLowerCase());
  if (emails.includes(a)) return true;
  const domain = emailDomain(a);
  return domain !== null && !isFreeMailDomain(domain) && emails.some((e) => emailDomain(e) === domain);
}

export type Headers = Record<string, string | undefined>;

const header = (headers: Headers, name: string) =>
  Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

/** Out-of-office and other automatic replies (rule 2): headers first, then the subject. */
export function isAutoReply(headers: Headers, subject: string | null): boolean {
  const auto = header(headers, 'Auto-Submitted');
  // Only a reply made automatically hides an email: "auto-generated" is how billing systems send invoices
  // and carriers their booking confirmations (RFC 3834).
  if (auto && /^\s*auto-replied/i.test(auto)) return true;
  if (header(headers, 'X-Autoreply') || header(headers, 'X-Autorespond')) return true;
  const precedence = header(headers, 'Precedence')?.toLowerCase();
  if (precedence === 'auto_reply') return true;
  // \b is ASCII-only, so the Arabic phrase is matched without it.
  return /^\s*(?:(?:out of (?:the )?office|automatic reply|auto(?:matic)?[- ]?reply|autoreply|abwesenheit|réponse automatique)\b|رد تلقائي)/i.test(
    subject ?? '',
  );
}

/** A newsletter or bulk mail: List-Unsubscribe or Precedence bulk/junk, and no reference in it (rule 2). */
export function isNewsletter(headers: Headers, referenceCount: number): boolean {
  const precedence = header(headers, 'Precedence')?.toLowerCase();
  const bulk = Boolean(header(headers, 'List-Unsubscribe')) || precedence === 'bulk' || precedence === 'junk';
  return bulk && referenceCount === 0;
}

/**
 * A delivery failure notice (NDR, 10-testing §5 edge case 6): from the mail system, or with its
 * subjects. Ignored, never treated as a reply, never chased.
 */
export function isDeliveryFailure(from: string | null, subject: string | null): boolean {
  const local = (from ?? '').toLowerCase().split('@')[0] ?? '';
  if (
    [
      'mailer-daemon',
      'postmaster',
      'mail-daemon',
      'microsoftexchange329e71ec88ae4615bbc36ab6ce41109e',
    ].includes(local)
  ) {
    return true;
  }
  return /^\s*(undeliverable|undelivered mail|delivery status notification|delivery has failed|mail delivery failed|returned mail|failure notice|message not delivered)\b/i.test(
    subject ?? '',
  );
}

/** Marsa's own email arriving in a synced mailbox (it was cc'd there): it carries our header. */
export function isSentByMarsa(headers: Headers): boolean {
  return Boolean(header(headers, 'x-marsa-approval-id'));
}

export interface AttachmentInfo {
  filename: string;
  contentType: string;
  sizeBytes: number;
  isInline: boolean;
  contentId?: string | null;
}

/**
 * Noise attachments (step 1): inline images under 10 KB and signature logos are not stored as
 * documents. Real images (a photo of a damaged carton) are kept.
 */
export function isNoiseAttachment(a: AttachmentInfo): boolean {
  const image = a.contentType.toLowerCase().startsWith('image/');
  if (!image) return false;
  if (a.isInline && a.sizeBytes < 10 * 1024) return true;
  return (
    /^(image\d{3}|outlook-|logo|signature|sig[_-]|linkedin|facebook|twitter|instagram|whatsapp)/i.test(
      a.filename,
    ) && a.sizeBytes < 50 * 1024
  );
}

/** Calendar invites are skipped; an attached .eml is unpacked once (edge case 10). */
export function attachmentHandling(
  a: Pick<AttachmentInfo, 'filename' | 'contentType'>,
): 'store' | 'unpack' | 'skip' {
  const name = a.filename.toLowerCase();
  const type = a.contentType.toLowerCase();
  if (name.endsWith('.ics') || type === 'text/calendar') return 'skip';
  if (name.endsWith('.eml') || type === 'message/rfc822') return 'unpack';
  return 'store';
}

/**
 * AI input limit for a message body (06 §10: the first 8,000 characters). A longer body is cut and the
 * cut is said in the text the AI reads (edge case 8), so it never mistakes a fragment for the whole.
 */
export function truncateForAi(body: string, max = 8000): { text: string; truncated: boolean } {
  if (body.length <= max) return { text: body, truncated: false };
  const note = `\n[Message truncated: ${body.length.toLocaleString('en-US')} characters in total]`;
  return { text: `${body.slice(0, max - note.length)}${note}`, truncated: true };
}

/** The same WhatsApp number whatever the spacing or a leading 00 (users type "+971 50 123 0001"). */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const digits = (v: string) => v.replace(/\D/g, '').replace(/^00/, '');
  return Boolean(a && b && digits(a) !== '' && digits(a) === digits(b));
}

/** What a classified email is, in words (the inbox, the Outlook add-in's header chip). */
export const CLASSIFICATION_LABEL: Record<string, string> = {
  quote_request: 'Quote request',
  booking: 'Booking',
  shipment_update: 'Shipment update',
  document_submission: 'Documents',
  supplier_invoice: 'Supplier invoice',
  rate_reply: 'Rate reply',
  customer_query: 'Customer question',
  complaint: 'Complaint',
  payment: 'Payment',
  internal: 'Internal',
  marketing: 'Marketing',
  other: 'Unsure',
};

/**
 * Classifications that belong on a shipment: an email of these kinds the crew could not link is
 * "Unlinked · pick a shipment" in the inbox. Quote requests and rate replies live on a quote instead.
 */
export const ABOUT_A_SHIPMENT: readonly MessageClassification[] = [
  'booking',
  'shipment_update',
  'document_submission',
  'customer_query',
  'complaint',
  'supplier_invoice',
];

/** The ignored reason a person's "not about a shipment" leaves on an email. */
export const NOT_ABOUT_A_SHIPMENT = 'not_about_a_shipment';

/** Classifications the crew does nothing with ("Nothing for your crew here" in Outlook). */
export const NOT_FOR_THE_CREW: readonly string[] = ['internal', 'marketing'];

/**
 * What a delivery failure says about the email it returns (02 §3.3 edge case "chase bounced"): the
 * Message-IDs it quotes (the original's headers), the recipients that failed, and the reason in a line.
 */
export function bounceDetails(
  bodyText: string | null,
  headers: Record<string, string> = {},
): { messageIds: string[]; recipients: string[]; reason: string | null } {
  const text = (bodyText ?? '').slice(0, 50_000);
  // Most telling first: the returned email's own Message-ID quoted in the report, then what the bounce
  // answers, then any other id in the text, and last the thread's older ids (References).
  const ids = new Set<string>();
  const quoted = text.match(/^\s*Message-ID:\s*<[^<>\s]+>/gim) ?? [];
  for (const source of [quoted.join(' '), headers['in-reply-to'] ?? '', text, headers.references ?? ''])
    for (const m of source.matchAll(/<([^<>\s@]{1,200}@[^<>\s]{1,200})>/g)) ids.add(`<${m[1]}>`);
  const recipients = new Set<string>();
  for (const m of text.matchAll(/(?:Final|Original)-Recipient:\s*rfc822;\s*([^\s<>;]+@[^\s<>;]+)/gi))
    recipients.add(m[1]!.toLowerCase());
  for (const m of text.matchAll(
    /(?:message (?:to|wasn't delivered to)|couldn't be delivered to|delivery to the following recipient[s]? failed[^\n]*\n\s*)\s*<?([^\s<>@]+@[^\s<>.]+(?:\.[^\s<>.,;]+)+)>?/gi,
  ))
    recipients.add(m[1]!.toLowerCase().replace(/[.,;]$/, ''));
  const diagnostic = /Diagnostic-Code:\s*[^;]*;\s*([^\n]{3,200})/i.exec(text)?.[1];
  const plain =
    /(address couldn't be found|does not exist|user unknown|mailbox (?:is )?(?:full|unavailable)|no such user|recipient (?:address )?rejected)[^\n.]{0,120}/i.exec(
      text,
    )?.[0];
  return {
    messageIds: [...ids],
    recipients: [...recipients],
    reason: (diagnostic ?? plain ?? null)?.trim() ?? null,
  };
}
