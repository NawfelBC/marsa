import { emailDomain } from './inbound';

// Email forwarding intake for pilots (B102): a client's staff forward emails to their alias on Marsa's
// shared mailbox (khaleej@usemarsa.com). Everything here is pure: which tenant a message is for, whether
// the person forwarding it is one of that client's people, whether their domain's authentication
// explicitly failed, and the original email recovered from inside the forward.

// ---------- routing ----------

/** The recipient headers read, in order: the envelope first, then what the sender wrote. */
export const RECIPIENT_HEADERS = ['delivered-to', 'x-original-to', 'to', 'cc'] as const;
export type RecipientHeader = (typeof RECIPIENT_HEADERS)[number];

export type ForwardRoute =
  | { kind: 'tenant'; tenantId: string; alias: string; header: RecipientHeader }
  | { kind: 'none' }
  | { kind: 'several'; tenantIds: string[] };

const ADDRESS = /[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** Every address in a header value ("Khaleej <khaleej@usemarsa.com>, b@x.ae"), lower case. */
export function addressesIn(value: string): string[] {
  return [...value.matchAll(ADDRESS)].map((m) => m[0].toLowerCase());
}

/**
 * The tenant a message is for: the first recipient header that names a known alias decides, and a
 * message that names the aliases of two tenants anywhere is never guessed (several). `aliases` maps a
 * lower-case alias to its tenant.
 */
export function routeForward(
  headers: Partial<Record<RecipientHeader, readonly string[]>>,
  aliases: ReadonlyMap<string, string>,
): ForwardRoute {
  let first: { tenantId: string; alias: string; header: RecipientHeader } | null = null;
  const tenants = new Set<string>();
  for (const header of RECIPIENT_HEADERS) {
    for (const value of headers[header] ?? []) {
      for (const address of addressesIn(value)) {
        const tenantId = aliases.get(address);
        if (!tenantId) continue;
        tenants.add(tenantId);
        first ??= { tenantId, alias: address, header };
      }
    }
  }
  if (!first) return { kind: 'none' };
  if (tenants.size > 1) return { kind: 'several', tenantIds: [...tenants].sort() };
  return { kind: 'tenant', ...first };
}

// ---------- the client's own people ----------

export interface SenderAllowlist {
  allowedSenderDomains: string[];
  allowedSenderAddresses: string[];
}

/** The forwarding person is one of the client's people: their exact address or their domain is listed. */
export function senderAllowed(address: string | null | undefined, list: SenderAllowlist): boolean {
  const a = address?.trim().toLowerCase();
  if (!a) return false;
  if (list.allowedSenderAddresses.some((x) => x.trim().toLowerCase() === a)) return true;
  const domain = emailDomain(a);
  return domain !== null && list.allowedSenderDomains.some((d) => normalizeDomain(d) === domain);
}

/** "@KhaleejCargo.ae " → "khaleejcargo.ae". */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^@/, '');
}

// ---------- anti-spoofing (RFC 8601 Authentication-Results) ----------

export interface AuthResult {
  method: string;
  result: string;
  /** The domain the result is about: header.from (DMARC), header.d (DKIM), smtp.mailfrom (SPF). */
  domain: string | null;
}

/** The results of one Authentication-Results header, comments removed. */
export function parseAuthenticationResults(value: string): AuthResult[] {
  const clean = value.replace(/\([^()]*\)/g, ' ');
  const segments = clean.split(';');
  // The first segment is the server's id ("mx.spacemail.com"), unless the header has none (Microsoft
  // 365's internal style starts with "spf=pass").
  const parts = /^\s*[a-z0-9-]+\s*=/i.test(segments[0] ?? '') ? segments : segments.slice(1);
  const out: AuthResult[] = [];
  for (const part of parts) {
    const m = /^\s*([a-z0-9-]+)\s*=\s*([a-z]+)/i.exec(part);
    if (!m) continue;
    const method = m[1]!.toLowerCase();
    const props = Object.fromEntries(
      [...part.matchAll(/([a-z]+\.[a-z-]+)\s*=\s*("?)([^\s";]+)\2/gi)].map((p) => [
        p[1]!.toLowerCase(),
        p[3]!.toLowerCase(),
      ]),
    );
    const raw =
      method === 'dmarc'
        ? props['header.from']
        : method === 'dkim'
          ? (props['header.d'] ?? props['header.i'])
          : method === 'spf'
            ? (props['smtp.mailfrom'] ?? props['smtp.helo'])
            : undefined;
    const domain = raw ? (raw.includes('@') ? emailDomain(raw) : normalizeDomain(raw)) : null;
    out.push({ method, result: m[2]!.toLowerCase(), domain });
  }
  return out;
}

/**
 * The id Spacemail's receiving server writes in its Authentication-Results header, as seen on a real
 * delivery to pilot@usemarsa.com on 2026-10-27 (B102). `FORWARDING_AUTHSERV_ID` overrides it.
 */
export const SPACEMAIL_AUTHSERV_ID = 'asp-relay-spacemail.jellyfish.systems';

/** The server id a header starts with ("mx.spacemail.com"), or null when it has none. */
export function authServId(value: string): string | null {
  const first =
    value
      .replace(/\([^()]*\)/g, ' ')
      .split(';')[0]
      ?.trim() ?? '';
  return first && !first.includes('=') ? first.split(/\s+/)[0]!.toLowerCase() : null;
}

/**
 * The headers our receiving server added: the topmost one and every one directly below it with the same
 * server id (Postfix with OpenDKIM and OpenDMARC adds one per check). The first header from another
 * server ends them: it came with the message and could be forged.
 */
export function trustedAuthHeaders(
  headersTopFirst: readonly string[],
  pinnedServId?: string | null,
): string[] {
  const [top, ...rest] = headersTopFirst;
  if (!top?.trim()) return [];
  const id = authServId(top);
  // With the receiving server's id pinned, a topmost header from anyone else is not ours: none is trusted.
  if (pinnedServId && id !== pinnedServId.toLowerCase()) return [];
  const out = [top];
  for (const h of rest) {
    if (id === null || authServId(h) !== id) break;
    out.push(h);
  }
  return out;
}

export type AuthVerdict = { kind: 'pass' } | { kind: 'missing' } | { kind: 'fail'; reason: string };

/**
 * Whether the forwarder's domain explicitly failed: DMARC failed, or both SPF and DKIM failed, across the
 * headers our receiving server added (`trustedAuthHeaders`). A missing header is accepted (and logged by the caller); "none", "softfail" or
 * "temperror" are not explicit failures.
 */
export function authVerdict(
  trusted: string | readonly string[] | null | undefined,
  forwarderDomain: string | null,
): AuthVerdict {
  const headers = (typeof trusted === 'string' ? [trusted] : (trusted ?? [])).filter((h) => h.trim());
  if (headers.length === 0) return { kind: 'missing' };
  const results = headers.flatMap(parseAuthenticationResults);
  const forDomain = (method: string) =>
    results.filter((r) => r.method === method && (r.domain === null || r.domain === forwarderDomain));
  if (forDomain('dmarc').some((r) => r.result === 'fail'))
    return { kind: 'fail', reason: `DMARC failed for ${forwarderDomain ?? 'the sender'}` };
  const spf = forDomain('spf');
  const dkim = forDomain('dkim');
  const spfFailed = spf.length > 0 && spf.every((r) => r.result === 'fail');
  const dkimFailed = dkim.length > 0 && dkim.every((r) => r.result === 'fail');
  if (spfFailed && dkimFailed)
    return { kind: 'fail', reason: `SPF and DKIM both failed for ${forwarderDomain ?? 'the sender'}` };
  return { kind: 'pass' };
}

// ---------- unwrapping an inline forward ----------

export interface ForwardedOriginal {
  from: { address: string; name: string | null };
  subject: string | null;
  /** As written in the forward ("Monday, October 26, 2026 9:41 AM"); parsed by `parseForwardDate`. */
  dateText: string | null;
  /** What the staff member wrote above the forward ("Please price this"), or empty. */
  note: string;
  /** The original email's body, without the forward's header block. */
  body: string;
}

/** Gmail ("---------- Forwarded message ---------"), Apple Mail ("Begin forwarded message:"), Arabic too. */
const FORWARD_MARKERS = [
  /^\s*-{2,}\s*forwarded message\s*-{2,}\s*$/i,
  /^\s*begin forwarded message\s*:\s*$/i,
  /^\s*-{2,}\s*الرسالة\s+(?:ال)?م\u064F?عاد(?:\u0629|\u064F)?\s+توجيهها\s*-{2,}\s*$/,
  /^\s*بداية\s+الرسالة\s+(?:ال)?م\u064F?عاد(?:\u0629|\u064F)?\s+توجيهها\s*:?\s*$/,
  /^\s*-{2,}\s*original message\s*-{2,}\s*$/i,
  // French: Apple Mail, and Outlook's "Message d'origine".
  /^\s*d[ée]but du message r[ée]exp[ée]di[ée]\s*:?\s*$/i,
  /^\s*-{2,}\s*message d['’]origine\s*-{2,}\s*$/i,
];
/** Outlook's separator line above its "From: … Sent: …" block. */
const OUTLOOK_RULE = /^\s*_{8,}\s*$/;

const FIELD: Record<'from' | 'date' | 'subject' | 'to' | 'cc', RegExp> = {
  // English, Arabic and French ("De :", "Envoyé :", "Objet :", "À :": French puts a space before the colon).
  from: /^\s*\*?(?:From|De|من)\*?\s*:\s*(.*)$/i,
  date: /^\s*\*?(?:Sent|Date|Envoy[ée]|التاريخ|تاريخ الإرسال|أ\u064F?رسل(?:ت)?(?:\s+في)?)\*?\s*:\s*(.*)$/i,
  subject: /^\s*\*?(?:Subject|Objet|الموضوع)\*?\s*:\s*(.*)$/i,
  to: /^\s*\*?(?:To|[ÀA]|إلى)\*?\s*:\s*(.*)$/i,
  cc: /^\s*\*?(?:Cc|نسخة(?:\s+إلى)?)\*?\s*:\s*(.*)$/i,
};

function fieldOf(line: string): { key: keyof typeof FIELD; value: string } | null {
  for (const key of Object.keys(FIELD) as Array<keyof typeof FIELD>) {
    const m = FIELD[key].exec(line);
    if (m) return { key, value: m[1]!.trim() };
  }
  return null;
}

/** "Hassan Ali <hassan@x.ae>", "Hassan Ali [mailto:hassan@x.ae]", "hassan@x.ae" → address and name. */
export function parseFromValue(value: string): { address: string; name: string | null } | null {
  const address = addressesIn(value)[0];
  if (!address) return null;
  const name = value
    .replace(/<[^>]*>|\[mailto:[^\]]*\]|\(mailto:[^)]*\)/gi, '')
    .replace(ADDRESS, '')
    .replace(/["'<>[\]]/g, '')
    .trim();
  return { address, name: name || null };
}

/** The header block that starts at `start` (field lines, blank lines inside it allowed until the body). */
function readBlock(lines: string[], start: number) {
  const fields: Partial<Record<keyof typeof FIELD, string>> = {};
  let i = start;
  while (i < lines.length && lines[i]!.trim() === '') i++;
  let last: keyof typeof FIELD | null = null;
  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === '') {
      if (fields.from) break;
      continue;
    }
    const f = fieldOf(line);
    if (f) {
      fields[f.key] ??= f.value;
      last = f.key;
      continue;
    }
    // Outlook wraps a long To: or Cc: list onto the next line.
    if (last && (last === 'to' || last === 'cc') && /^\s+\S/.test(line)) continue;
    break;
  }
  return { fields, end: i };
}

/**
 * The original email inside one inline forward, or null when the text holds no forward we can read
 * (then the caller keeps the forward as it is). Only the first forward is unwrapped; call again on
 * `body` for a forward of a forward.
 */
export function unwrapInlineForward(text: string): ForwardedOriginal | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let blockStart = -1;
    if (FORWARD_MARKERS.some((m) => m.test(line))) blockStart = i + 1;
    else if (OUTLOOK_RULE.test(line) && fieldOf(lines[i + 1] ?? '')?.key === 'from') blockStart = i + 1;
    else if (fieldOf(line)?.key === 'from' && fieldOf(lines[i + 1] ?? '')?.key === 'date') blockStart = i;
    if (blockStart < 0) continue;
    const { fields, end } = readBlock(lines, blockStart);
    const from = fields.from ? parseFromValue(fields.from) : null;
    if (!from) continue;
    return {
      from,
      subject: fields.subject?.trim() || null,
      dateText: fields.date ?? null,
      note: lines.slice(0, i).join('\n').trim(),
      body: lines.slice(end).join('\n').trim(),
    };
  }
  return null;
}

/**
 * The original behind one or more forwards: unwrapped again while the sender found is still one of the
 * client's own people (a colleague forwarded it to the person who forwarded it to Marsa), at most
 * `maxDepth` times. The notes of every level are kept, outermost first.
 */
export function unwrapForwardChain(
  text: string,
  isInternal: (address: string) => boolean,
  maxDepth = 4,
): (ForwardedOriginal & { depth: number }) | null {
  let current = unwrapInlineForward(text);
  if (!current) return null;
  const notes = [current.note];
  let depth = 1;
  while (depth < maxDepth && isInternal(current.from.address)) {
    const next = unwrapInlineForward(current.body);
    if (!next) break;
    notes.push(next.note);
    current = next;
    depth++;
  }
  return { ...current, note: notes.filter(Boolean).join('\n\n'), depth };
}

const SUBJECT_PREFIX = /^\s*((fwd?|fw|tr|wg|re|إعادة توجيه|رد)\s*:\s*)+/i;

/** "Fwd: FW: RFQ DXB-FRA" → "RFQ DXB-FRA" (the original subject when the forward has no header block). */
export function stripForwardPrefixes(subject: string | null): string | null {
  if (subject === null) return null;
  return subject.replace(SUBJECT_PREFIX, '').trim() || subject.trim();
}

const FRENCH_MONTHS: Record<string, string> = {
  janv: 'January',
  janvier: 'January',
  févr: 'February',
  février: 'February',
  mars: 'March',
  avr: 'April',
  avril: 'April',
  mai: 'May',
  juin: 'June',
  juil: 'July',
  juillet: 'July',
  août: 'August',
  sept: 'September',
  septembre: 'September',
  oct: 'October',
  octobre: 'October',
  nov: 'November',
  novembre: 'November',
  déc: 'December',
  décembre: 'December',
};

const ARABIC_MONTHS: Record<string, string> = {
  يناير: 'January',
  فبراير: 'February',
  مارس: 'March',
  أبريل: 'April',
  ابريل: 'April',
  مايو: 'May',
  يونيو: 'June',
  يوليو: 'July',
  أغسطس: 'August',
  اغسطس: 'August',
  سبتمبر: 'September',
  أكتوبر: 'October',
  اكتوبر: 'October',
  نوفمبر: 'November',
  ديسمبر: 'December',
};

/**
 * A forward's date line as a Date, or null when it cannot be read with confidence. "at", weekday names
 * in Arabic and zone names like GST are dropped; a date without a zone is read as UTC+4 (the Gulf), so a
 * guess is at most a few hours off and never a day in the future of the forward.
 */
export function parseForwardDate(text: string | null, notAfter: Date): Date | null {
  if (!text) return null;
  let t = text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  for (const [ar, en] of Object.entries(ARABIC_MONTHS)) t = t.replace(ar, en);
  // French ("mar. 27 oct. 2026 à 19:52"): the weekday dropped, the month in English, "à" like "at".
  t = t
    .replace(/^\s*(lun|mar|mer|jeu|ven|sam|dim)[a-z]*\.?,?\s+(?=\d)/i, '')
    .split(/\s+/)
    .map((token) => FRENCH_MONTHS[token.toLowerCase().replace(/\.$/, '')] ?? token)
    .join(' ')
    .replace(/\s+à\s+/i, ' ');
  t = t
    .replace(/(\d)\s*ص(?=\s|$)/, '$1 AM')
    .replace(/(\d)\s*م(?=\s|$)/, '$1 PM')
    .replace(/\s+at\s+/i, ' ')
    .replace(/[؀-ۿ]+،?/g, ' ')
    .replace(/,/g, ' ')
    .replace(/\b(GST|GMT\+4|UAE)\b/i, '+04:00')
    .replace(/\s+/g, ' ')
    .trim();
  const hasZone = /([+-]\d{2}:?\d{2}|\bGMT\b|\bUTC\b|Z$)/i.test(t);
  const parsed = Date.parse(hasZone ? t : `${t} +04:00`);
  if (Number.isNaN(parsed)) return null;
  const d = new Date(parsed);
  if (d.getTime() > notAfter.getTime() || d.getUTCFullYear() < 2000) return null;
  return d;
}

/**
 * The warning shown wherever an email's sender is displayed when that sender was read from inside a
 * forward (B102): the forward's header block is plain text the staff member's email app wrote, so it
 * can be edited. The staff member is verified; the original sender is not.
 */
export function forwardedSenderNote(m: {
  forwardedByName?: string | null;
  forwardedByAddress?: string | null;
}): string | null {
  const by = m.forwardedByName ?? m.forwardedByAddress;
  return by ? `Forwarded by ${by} · sender not verified` : null;
}
