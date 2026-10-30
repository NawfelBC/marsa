// RFC 5322 emails for rate-memory fixtures and the fake Outlook export (M14): UTF-8 text bodies, RFC 2047
// subjects and names, attachments in base64, and the threading headers a real mail client writes. The
// same input always gives the same bytes.

export interface MimeAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface MimeEmail {
  from: { address: string; name: string };
  to: Array<{ address: string; name?: string }>;
  cc?: Array<{ address: string; name?: string }>;
  subject: string;
  date: Date;
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  text: string;
  attachments?: MimeAttachment[];
  /** Extra headers (Precedence, List-Unsubscribe, Auto-Submitted). */
  headers?: Record<string, string>;
}

const needsEncoding = (s: string) => /[^\x20-\x7e]/.test(s);
const word = (s: string) =>
  needsEncoding(s) ? `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=` : s;
const address = (a: { address: string; name?: string }) =>
  a.name
    ? `${needsEncoding(a.name) ? word(a.name) : `"${a.name.replace(/"/g, '')}"`} <${a.address}>`
    : a.address;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** RFC 5322 date in Dubai time (+0400), the way the forwarder's mail client writes it. */
export function rfcDate(d: Date): string {
  const local = new Date(d.getTime() + 4 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${DAYS[local.getUTCDay()]}, ${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]} ${local.getUTCFullYear()} ${p(local.getUTCHours())}:${p(local.getUTCMinutes())}:${p(local.getUTCSeconds())} +0400`;
}

const base64Lines = (bytes: Uint8Array) =>
  (
    Buffer.from(bytes)
      .toString('base64')
      .match(/.{1,76}/g) ?? []
  ).join('\r\n');

export function buildEml(e: MimeEmail): Uint8Array {
  const boundary = `----=_Part_${e.messageId.replace(/[^a-z0-9]/gi, '').slice(0, 24)}`;
  const lines = [
    `From: ${address(e.from)}`,
    `To: ${e.to.map(address).join(', ')}`,
    ...(e.cc?.length ? [`Cc: ${e.cc.map(address).join(', ')}`] : []),
    `Subject: ${word(e.subject)}`,
    `Date: ${rfcDate(e.date)}`,
    `Message-ID: ${e.messageId}`,
    ...(e.inReplyTo ? [`In-Reply-To: ${e.inReplyTo}`] : []),
    ...(e.references?.length ? [`References: ${e.references.join(' ')}`] : []),
    ...Object.entries(e.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    'MIME-Version: 1.0',
  ];
  const textPart = [
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(new TextEncoder().encode(e.text)),
  ];
  if (!e.attachments?.length) return new TextEncoder().encode([...lines, ...textPart, ''].join('\r\n'));
  const parts = [
    ...lines,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...textPart,
    ...e.attachments.flatMap((a) => [
      `--${boundary}`,
      `Content-Type: ${a.contentType}; name="${a.filename}"`,
      `Content-Disposition: attachment; filename="${a.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(a.bytes),
    ]),
    `--${boundary}--`,
    '',
  ];
  return new TextEncoder().encode(parts.join('\r\n'));
}

/** The "From " line of an mbox and the message with ">From " escaped (mboxrd). */
export function mboxEntry(e: MimeEmail, eml: Uint8Array, labels: string): string {
  const d = e.date;
  const asctime = `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${d.toISOString().slice(11, 19)} ${d.getUTCFullYear()}`;
  const text = new TextDecoder()
    .decode(eml)
    .replace(/\r\n/g, '\n')
    .replace(/^(>*From )/gm, '>$1');
  return `From ${e.from.address} ${asctime}\nX-Gmail-Labels: ${labels}\n${text}\n`;
}
