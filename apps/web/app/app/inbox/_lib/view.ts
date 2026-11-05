import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import type {
  Channel,
  ConversationState,
  LinkMethod,
  MessageClassification,
  MessageStatus,
  QuoteStatus,
  SupplierInvoiceStatus,
} from '@marsa/core/enums';
import { ABOUT_A_SHIPMENT, CLASSIFICATION_LABEL, NOT_ABOUT_A_SHIPMENT } from '@marsa/core/inbound';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';

// What the inbox says about a message (design/screens/Inbox, PhoneInbox): its chips, the phone's one
// line, "What Marsa did", and the words in the email a value was read from. Pure, so it is unit-tested.

export type TagTone = 'accent' | 'ok' | 'warn' | 'crit' | 'muted';

/** A chip on a desktop row; `tone: null` is the plain grey chip. `link` draws the chain icon. */
export interface Tag {
  text: string;
  tone: TagTone | null;
  link?: boolean;
}

/** What the views need to know about a message (a list row or the open one). */
export interface MessageFacts {
  channel: Channel;
  status: MessageStatus;
  classification: MessageClassification | null;
  processingError: string | null;
  /** Stored while the Operations Coordinator was off (`mailSyncRepo.CREW_OFF_NOTE`). */
  crewOff: boolean;
  ignoredReason: string | null;
  conversationState: ConversationState | null;
  shipmentRef: string | null;
  linkMethod: LinkMethod | null;
  attachments: number;
  work: {
    quote: { number: string; status: QuoteStatus } | null;
    documents: Array<{ docType: string; title: string }>;
    invoice: { invoiceNumber: string | null; status: SupplierInvoiceStatus } | null;
    repliedAt: Date | null;
    rates: { requestRef: string; quoteNumber: string | null; late: boolean } | null;
  };
}

/** The crew member each kind of email goes to, as the design names it ("Quote request → Pricing Officer"). */
const HANDLED_BY: Partial<Record<MessageClassification, CrewRoleKey>> = {
  quote_request: 'pricing_officer',
  supplier_invoice: 'accounts_payable_officer',
  rate_reply: 'procurement_officer',
  document_submission: 'documentation_officer',
};

export const IGNORED_LABEL: Record<string, string> = {
  auto_reply: 'automatic reply',
  sent_by_marsa: 'sent by Marsa',
  newsletter: 'newsletter',
  ignored_sender: 'sender on the ignore list',
  duplicate: 'a copy of an email already stored',
  [NOT_ABOUT_A_SHIPMENT]: 'not about a shipment',
};

const QUOTE_STATE: Record<QuoteStatus, string> = {
  extracting: 'being read',
  pricing: 'being priced',
  needs_rates: 'waiting for partner rates',
  draft: 'drafted',
  pending_approval: 'waiting for approval',
  sent: 'sent',
  won: 'won',
  lost: 'lost',
  expired: 'expired',
  cancelled: 'cancelled',
};

const INVOICE_STATE: Record<SupplierInvoiceStatus, { text: string; tone: TagTone | null }> = {
  received: { text: 'being checked', tone: null },
  checking: { text: 'being checked', tone: null },
  flagged: { text: 'needs review', tone: 'warn' },
  ready_to_post: { text: 'ready to post', tone: null },
  pending_approval: { text: 'waiting for approval', tone: null },
  posted: { text: 'posted', tone: null },
  rejected: { text: 'sent back', tone: null },
  duplicate: { text: 'a duplicate', tone: 'warn' },
};

const crewTitle = (key: CrewRoleKey) => CREW[key].title;

/** Why a message waits, or what happened to it before the crew placed it; null once processed. */
function statusTag(m: MessageFacts): Tag | null {
  if (m.status === 'new') {
    if (m.crewOff) return { text: 'Coordinator switched off', tone: 'muted' };
    return { text: m.processingError ? 'Waiting for AI' : 'Being read', tone: 'muted' };
  }
  if (m.status === 'failed') return { text: 'Could not be read', tone: 'crit' };
  if (m.status === 'needs_review') {
    return m.classification === 'other' || !m.classification
      ? { text: 'Unsure what it is', tone: 'warn' }
      : { text: 'Which shipment?', tone: 'warn' };
  }
  if (m.status === 'ignored') {
    return { text: `Ignored · ${IGNORED_LABEL[m.ignoredReason ?? ''] ?? 'by a rule'}`, tone: 'muted' };
  }
  return null;
}

/** Waiting for a person: the review list, a quote to approve, an invoice to review (the row's accent dot). */
export function waitsForYou(m: MessageFacts): boolean {
  return (
    m.status === 'needs_review' ||
    m.status === 'failed' ||
    (m.status === 'new' && m.processingError !== null) ||
    m.work.quote?.status === 'pending_approval' ||
    m.work.invoice?.status === 'flagged' ||
    m.conversationState === 'handed_over'
  );
}

/** An email of a shipment kind that the crew processed without finding its shipment. */
export function isUnlinked(m: MessageFacts): boolean {
  if (m.channel !== 'email' || m.shipmentRef) return false;
  if (m.status === 'processed')
    return m.classification !== null && ABOUT_A_SHIPMENT.includes(m.classification);
  return m.status === 'needs_review' || m.status === 'failed';
}

/** The desktop row's chips, most telling first (design/screens/Inbox). */
export function inboxTags(m: MessageFacts): Tag[] {
  const tags: Tag[] = [];
  const status = statusTag(m);
  if (status) tags.push(status);
  if (m.shipmentRef) tags.push({ text: `Linked to ${m.shipmentRef}`, tone: null, link: true });
  else if (m.status === 'processed' && isUnlinked(m))
    tags.push({ text: 'Unlinked · pick a shipment', tone: 'warn' });
  if (m.status === 'processed' && m.classification) {
    const role = HANDLED_BY[m.classification];
    if (role)
      tags.push({ text: `${CLASSIFICATION_LABEL[m.classification]} → ${crewTitle(role)}`, tone: null });
  }
  if (m.work.quote) {
    tags.push({
      text: `${m.work.quote.number} ${QUOTE_STATE[m.work.quote.status]}`,
      tone: m.work.quote.status === 'pending_approval' ? 'accent' : null,
    });
  }
  if (m.work.invoice) {
    const state = INVOICE_STATE[m.work.invoice.status];
    tags.push({
      text: `${m.work.invoice.invoiceNumber ?? 'Invoice'} ${state.text}`,
      tone: state.tone,
    });
  }
  if (m.channel === 'whatsapp') {
    if (m.conversationState === 'handed_over') tags.push({ text: 'Handed to a person', tone: 'warn' });
    else if (m.work.repliedAt)
      tags.push({ text: `Answered by ${crewTitle('customer_service_officer')}`, tone: null });
  }
  if (m.attachments > 0) {
    tags.push({ text: `${m.attachments} attachment${m.attachments === 1 ? '' : 's'}`, tone: null });
  }
  return tags;
}

/** The phone row's one line: what the crew did, or what waits (design/screens/PhoneInbox). */
export function phoneLine(m: MessageFacts): { text: string; tone: TagTone } {
  const status = statusTag(m);
  if (status && m.status !== 'ignored') return { text: status.text, tone: status.tone ?? 'muted' };
  const q = m.work.quote;
  if (q?.status === 'pending_approval')
    return { text: `Quote ${q.number} drafted · waiting for you`, tone: 'accent' };
  const inv = m.work.invoice;
  if (inv?.status === 'flagged') {
    return {
      text: `${m.shipmentRef ? `Linked to ${m.shipmentRef} · ` : ''}${inv.invoiceNumber ?? 'invoice'} needs review`,
      tone: 'warn',
    };
  }
  if (m.channel === 'whatsapp' && m.conversationState === 'handed_over')
    return { text: 'Handed to a person', tone: 'warn' };
  if (m.shipmentRef) {
    const reply = m.channel === 'whatsapp' && m.work.repliedAt ? ' · answered' : '';
    return { text: `Linked to ${m.shipmentRef}${reply}`, tone: 'ok' };
  }
  if (m.channel === 'whatsapp' && m.work.repliedAt) {
    return { text: `Answered by ${crewTitle('customer_service_officer')}`, tone: 'ok' };
  }
  if (q) return { text: `Quote ${q.number} ${QUOTE_STATE[q.status]}`, tone: 'muted' };
  if (isUnlinked(m)) return { text: 'Unlinked · pick a shipment', tone: 'warn' };
  if (status) return { text: status.text, tone: 'muted' };
  const label = m.classification ? CLASSIFICATION_LABEL[m.classification] : null;
  return { text: label ?? 'Read by the crew', tone: 'muted' };
}

const METHOD: Record<LinkMethod, string> = {
  reference_match: 'Matched a reference in the email to',
  thread: 'Linked it by its email thread to',
  ai: 'Read it and linked it to',
  manual: 'A person linked it to',
};

/** "What Marsa did" on the open message, in order. Empty while nothing has happened yet. */
export function whatMarsaDid(m: MessageFacts): string[] {
  const done: string[] = [];
  if (m.status === 'ignored') {
    done.push(
      m.ignoredReason === NOT_ABOUT_A_SHIPMENT
        ? 'A person marked it as not about a shipment'
        : `Set it aside: ${IGNORED_LABEL[m.ignoredReason ?? ''] ?? 'an ignore rule'}`,
    );
    return done;
  }
  if (m.shipmentRef && m.linkMethod) done.push(`${METHOD[m.linkMethod]} ${m.shipmentRef}`);
  else if (m.shipmentRef) done.push(`Linked it to ${m.shipmentRef}`);
  for (const d of m.work.documents) {
    done.push(`Read the ${lowerFirst(d.title)}${m.shipmentRef ? ` and filed it on ${m.shipmentRef}` : ''}`);
  }
  const q = m.work.quote;
  if (q)
    done.push(`Passed it to the ${crewTitle('pricing_officer')}: quote ${q.number} ${QUOTE_STATE[q.status]}`);
  const r = m.work.rates;
  if (r)
    done.push(
      `Passed the rates to the ${crewTitle('procurement_officer')}: added to ${r.requestRef}${
        r.quoteNumber ? ` for ${r.quoteNumber}` : ''
      }${r.late && r.quoteNumber ? `, compared with the price already quoted` : ''}`,
    );
  const inv = m.work.invoice;
  if (inv) {
    done.push(
      `Passed ${inv.invoiceNumber ? `invoice ${inv.invoiceNumber}` : 'the invoice'} to the ${crewTitle('accounts_payable_officer')}: ${INVOICE_STATE[inv.status].text}`,
    );
  }
  if (m.channel === 'whatsapp') {
    if (m.work.repliedAt) done.push('Answered on WhatsApp');
    if (m.conversationState === 'handed_over') done.push('Handed the conversation to a person');
  }
  if (m.status === 'needs_review')
    done.push('Could not tell which shipment it is about: it waits for a person');
  if (m.status === 'failed') done.push('Could not read it: it waits for a person');
  return done;
}

/** Acronyms keep their capitals ("B/L", "AWB"); other titles read mid-sentence ("the arrival notice"). */
function lowerFirst(title: string): string {
  const first = title.split(' ')[0] ?? '';
  return first.length > 1 && first === first.toUpperCase()
    ? title
    : title.charAt(0).toLowerCase() + title.slice(1);
}

/** The row's time: the clock today, the date before. */
export function rowTime(at: Date | null, now: Date, timeZone: string): string {
  if (!at) return '';
  return localDateString(at, timeZone) === localDateString(now, timeZone)
    ? clockTime(at, timeZone)
    : shortDate(at, timeZone);
}

/**
 * The email's text cut where a value read from its documents appears, so each can be highlighted
 * ("Highlighted words in the email are where each value came from"). Case-insensitive; values under
 * three characters are skipped (they would mark half the email); the longest value wins an overlap.
 */
export function markValues(text: string, values: string[]): Array<{ text: string; mark: boolean }> {
  const wanted = [...new Set(values.map((v) => v.trim()).filter((v) => v.length >= 3))].sort(
    (a, b) => b.length - a.length,
  );
  if (wanted.length === 0 || text === '') return text === '' ? [] : [{ text, mark: false }];
  const lower = text.toLowerCase();
  const taken: Array<[number, number]> = [];
  for (const v of wanted) {
    const needle = v.toLowerCase();
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) {
      const end = at + needle.length;
      if (!taken.some(([s, e]) => at < e && end > s)) taken.push([at, end]);
    }
  }
  taken.sort((a, b) => a[0] - b[0]);
  const parts: Array<{ text: string; mark: boolean }> = [];
  let pos = 0;
  for (const [s, e] of taken) {
    if (s > pos) parts.push({ text: text.slice(pos, s), mark: false });
    parts.push({ text: text.slice(s, e), mark: true });
    pos = e;
  }
  if (pos < text.length) parts.push({ text: text.slice(pos), mark: false });
  return parts;
}
