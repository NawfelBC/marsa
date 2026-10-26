import { ruleAllowed } from '@marsa/core/memory';
import type { z } from 'zod';
import { numbersIn, quoteFound } from './evidence';
import type {
  KnowledgeAnswer,
  KnowledgeAnswerInput,
  KnowledgeQuery,
  KnowledgeQueryInput,
  LocationInput,
  LocationResolution,
  OcrInput,
  OcrText,
  PaymentReply,
  PaymentReplyInput,
  ReminderDraft,
  ReminderDraftInput,
  RuleProposal,
  RuleProposalInput,
  TenderCoverDraft,
  TenderCoverInput,
  TenderMapInput,
  TenderSheetMapping,
} from './schemas/back-office';

// Post-checks of the Full package's prompts (06 §6 step 10, §10): drafts only use the numbers they were
// given; a mapping points at real columns; a location is one of code's candidates; an answer cites only
// passages it was given (grounded with no citation is not grounded); a rule never touches prices.

type Fail = { ok: false; reason: string };

function numberGuard(written: string, given: string): { ok: true } | Fail {
  const allowed = new Set(numbersIn(given));
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}

export function checkReminderDraft(
  data: z.infer<typeof ReminderDraft>,
  input: z.input<typeof ReminderDraftInput>,
): { ok: true; data: z.infer<typeof ReminderDraft> } | Fail {
  const given = [
    input.customer.name,
    input.contact.name ?? '',
    input.totalOverdue,
    input.staffSignature,
    ...input.invoices.flatMap((i) => [i.number, i.issueDate, i.dueDate, String(i.daysOverdue), i.balance]),
  ].join(' ');
  const text = `${data.subject}\n${data.body}`;
  const guard = numberGuard(text, given);
  if (!guard.ok) return guard;
  const missing = input.invoices.filter((i) => !text.includes(i.number));
  if (missing.length)
    return { ok: false, reason: `The reminder must list ${missing.map((i) => i.number).join(', ')}` };
  return { ok: true, data };
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
const DAY = 86_400_000;

/**
 * A reply to a reminder: the intent must rest on the reply's own words, invoice numbers must be open
 * ones the reply names, and a promised day must be a real date from today to 120 days ahead (else the
 * promise is kept, without a date, at a confidence that sends it to a person).
 */
export function checkPaymentReply(
  data: z.infer<typeof PaymentReply>,
  input: z.input<typeof PaymentReplyInput>,
): { data: z.infer<typeof PaymentReply>; confidence: number } {
  const text = `${input.reply.subject ?? ''}\n${input.reply.bodyText}`;
  const said = squash(text);
  const invoiceNumbers = input.openInvoices
    .map((i) => i.number)
    .filter((n) => data.invoiceNumbers.some((d) => squash(d) === squash(n)) && said.includes(squash(n)));
  const grounded = data.quote !== null && quoteFound(text, data.quote);
  let promisedDate: string | null = null;
  if (data.intent === 'promise' && data.promisedDate && /^\d{4}-\d{2}-\d{2}$/.test(data.promisedDate)) {
    const at = Date.parse(`${data.promisedDate}T00:00:00Z`);
    const today = Date.parse(`${input.today}T00:00:00Z`);
    if (Number.isFinite(at) && at >= today && at <= today + 120 * DAY) promisedDate = data.promisedDate;
  }
  let confidence = data.confidence;
  if ((data.intent === 'dispute' || data.intent === 'promise' || data.intent === 'paid') && !grounded)
    confidence = Math.min(confidence, 0.5);
  if (data.intent === 'promise' && !promisedDate) confidence = Math.min(confidence, 0.5);
  return {
    data: { ...data, invoiceNumbers, promisedDate, quote: grounded ? data.quote : null },
    confidence,
  };
}

export function checkTenderMapping(
  data: z.infer<typeof TenderSheetMapping>,
  input: z.input<typeof TenderMapInput>,
): { ok: true; data: z.infer<typeof TenderSheetMapping>; confidence: number } | Fail {
  const sheet = input.sheets.find((s) => s.name === data.sheet);
  if (!sheet) return { ok: false, reason: `No sheet named ${data.sheet}` };
  const width = Math.max(0, ...sheet.rows.map((r) => r.length));
  const columns = data.columns.filter((c) => c.index >= 0 && c.index < width);
  const has = (field: string) => columns.some((c) => c.field === field);
  if (!has('origin') || !has('destination'))
    return { ok: false, reason: 'A tender needs an origin and a destination column' };
  if (!has('price_to_fill')) return { ok: false, reason: 'No column to write the prices into' };
  const priceColumn = columns.find((c) => c.field === 'price_to_fill');
  const outputColumns = {
    price:
      data.outputColumns.price !== null &&
      columns.some((c) => c.index === data.outputColumns.price && c.field === 'price_to_fill')
        ? data.outputColumns.price
        : (priceColumn?.index ?? null),
    transit:
      data.outputColumns.transit !== null && data.outputColumns.transit < width
        ? data.outputColumns.transit
        : null,
  };
  const key = columns.filter((c) => ['origin', 'destination', 'price_to_fill'].includes(c.field));
  const confidence = Math.min(1, ...key.map((c) => c.confidence));
  return { ok: true, data: { ...data, columns, outputColumns }, confidence };
}

export function checkLocations(
  data: z.infer<typeof LocationResolution>,
  input: z.input<typeof LocationInput>,
): { data: z.infer<typeof LocationResolution>; confidence: number } {
  const byId = new Map(input.items.map((i) => [i.id, i]));
  const items = data.items
    .filter((r) => byId.has(r.id))
    .map((r) => {
      const known = r.code !== null && byId.get(r.id)!.candidates.some((c) => c.code === r.code);
      // A code that is not one of code's candidates is never used: a person picks.
      return known ? r : { ...r, code: null, confidence: 0, reason: r.reason ?? 'Not one of the candidates' };
    });
  const resolved = items.filter((r) => r.code !== null).map((r) => r.confidence);
  return { data: { items }, confidence: resolved.length ? Math.min(...resolved) : 0 };
}

export function checkTenderCover(
  data: z.infer<typeof TenderCoverDraft>,
  input: z.input<typeof TenderCoverInput>,
): { ok: true; data: z.infer<typeof TenderCoverDraft> } | Fail {
  const t = input.tender;
  const given = [
    input.customer.name,
    input.customer.contactName ?? '',
    t.name,
    String(t.laneCount),
    String(t.pricedCount),
    String(t.gapCount),
    t.validUntil ?? '',
    ...input.assumptions,
    ...input.exclusions,
    input.signature,
  ].join(' ');
  const guard = numberGuard(`${data.subject}\n${data.body}`, given);
  return guard.ok ? { ok: true, data } : guard;
}

export function checkKnowledgeQuery(
  data: z.infer<typeof KnowledgeQuery>,
  input: z.input<typeof KnowledgeQueryInput>,
): z.infer<typeof KnowledgeQuery> {
  const known = input.knownCustomers.some((c) => c.id === data.mentionedCustomerId);
  return known ? data : { ...data, mentionedCustomerId: null };
}

/**
 * Citations must be passages it was given (others are dropped); grounded with no citation left is not
 * grounded (06 §10). The answer's numbers must be in the passages or the question.
 */
export function checkKnowledgeAnswer(
  data: z.infer<typeof KnowledgeAnswer>,
  input: z.input<typeof KnowledgeAnswerInput>,
): { ok: true; data: z.infer<typeof KnowledgeAnswer> } | Fail {
  const ids = new Set(input.chunks.map((c) => c.chunkId));
  const citations = [...new Set(data.citations.filter((c) => ids.has(c)))];
  const grounded = data.grounded && citations.length > 0;
  if (grounded) {
    const given = [input.question, ...input.chunks.map((c) => `${c.sourceTitle} ${c.text}`)].join(' ');
    const guard = numberGuard(data.answer, given);
    if (!guard.ok) return guard;
  }
  return { ok: true, data: { ...data, grounded, citations: grounded ? citations : [] } };
}

export function checkRuleProposal(
  data: z.infer<typeof RuleProposal>,
  input: z.input<typeof RuleProposalInput>,
): z.infer<typeof RuleProposal> {
  const evidenceCount = Math.min(data.evidenceCount, input.corrections.length);
  if (!data.propose || !data.instruction)
    return { ...data, propose: false, instruction: null, evidenceCount };
  // A rule never changes prices, margins or VAT: those are settings (06 §10).
  if (!ruleAllowed(data.instruction))
    return {
      ...data,
      propose: false,
      evidenceCount,
      notes: `Not a rule: "${data.instruction}" changes prices, margins or VAT. Change the settings instead.`,
    };
  return { ...data, evidenceCount };
}

export function checkOcr(
  data: z.infer<typeof OcrText>,
  input: z.input<typeof OcrInput>,
): { ok: true; data: z.infer<typeof OcrText> } | Fail {
  const outside = data.pages.filter((p) => p.page < input.fromPage || p.page > input.toPage);
  return outside.length
    ? {
        ok: false,
        reason: `Pages outside ${input.fromPage}–${input.toPage}: ${outside.map((p) => p.page).join(', ')}`,
      }
    : { ok: true, data };
}
