import type { z } from 'zod';
import { numbersIn, quoteFound } from './evidence';
import type {
  ConciergeReply,
  ConciergeReplyInput,
  FollowupDraft,
  FollowupDraftInput,
  QuoteOutcome,
  QuoteOutcomeInput,
} from './schemas/sales';

// Post-checks of the Sales Coordinator's and the Customer Service Officer's prompts (06 §6 step 10,
// §4.6, §10): drafts only use the numbers they were given; an outcome points at a real option and quotes
// the reply; a WhatsApp answer only talks about the customer's own shipments, and complaints and
// requests for a person always go to a person.

type Guard = { ok: true } | { ok: false; reason: string };

function numberGuard(written: string, given: string): Guard {
  const allowed = new Set(numbersIn(given));
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}

export function checkFollowupDraft(
  data: z.infer<typeof FollowupDraft>,
  input: z.input<typeof FollowupDraftInput>,
): { ok: true; data: z.infer<typeof FollowupDraft> } | { ok: false; reason: string } {
  const q = input.quote;
  const h = input.history;
  const given = [
    input.customer.name,
    input.customer.contactName ?? '',
    input.signature,
    q ? [q.number, q.route, q.bestOption ?? '', q.validUntil ?? '', q.sent].join(' ') : '',
    h ? [h.lastShipment, h.usually, h.usualLane ?? ''].join(' ') : '',
  ].join(' ');
  const guard = numberGuard(`${data.subject ?? ''}\n${data.body}`, given);
  if (!guard.ok) return guard;
  if (q && !`${data.subject ?? ''}\n${data.body}`.includes(q.number)) {
    return { ok: false, reason: `The follow-up must name the quote ${q.number}` };
  }
  if (input.channel === 'whatsapp' && data.body.length > 700) {
    return { ok: false, reason: 'The WhatsApp message is longer than 700 characters' };
  }
  return { ok: true, data: input.channel === 'whatsapp' ? { ...data, subject: null } : data };
}

/**
 * The option must be one the quote offered (else null), and the supporting words must be in the reply
 * (else dropped); either lowers the confidence, so the outcome is proposed instead of recorded.
 */
export function checkQuoteOutcome(
  data: z.infer<typeof QuoteOutcome>,
  input: z.input<typeof QuoteOutcomeInput>,
): { data: z.infer<typeof QuoteOutcome>; confidence: number } {
  let confidence = data.confidence;
  // Only an accepted quote has a chosen option.
  let chosen = data.outcome === 'won' ? data.chosenOptionLabel : null;
  if (chosen !== null && !input.quote.options.some((o) => o.label === chosen)) {
    chosen = null;
    confidence *= 0.5;
  }
  let reasonQuote = data.reasonQuote;
  if (reasonQuote !== null && !quoteFound(input.reply.bodyText, reasonQuote)) {
    reasonQuote = null;
    confidence *= 0.7;
  }
  // Won or lost with nothing in the reply to show for it is a guess.
  if ((data.outcome === 'won' || data.outcome === 'lost') && reasonQuote === null)
    confidence = Math.min(confidence, 0.6);
  return { data: { ...data, chosenOptionLabel: chosen, reasonQuote, confidence }, confidence };
}

export function checkConciergeReply(
  data: z.infer<typeof ConciergeReply>,
  input: z.input<typeof ConciergeReplyInput>,
): { ok: true; data: z.infer<typeof ConciergeReply> } | { ok: false; reason: string } {
  const given = [
    input.customer.name ?? '',
    input.customer.contactName ?? '',
    input.message,
    ...input.recentConversation.map((m) => m.text),
    ...input.customerShipments.flatMap((s) => [
      s.ref,
      s.route,
      s.stage,
      s.eta ?? '',
      s.lastEvent ?? '',
      ...s.missingFromCustomer,
    ]),
    ...input.faq,
    ...input.instantPriceLanes.flatMap((l) => [l.lane, l.priceText]),
    input.handoverContact ?? '',
  ].join(' ');
  const guard = numberGuard(data.reply, given);
  if (!guard.ok) return guard;
  if (data.reply.length > 1000)
    return { ok: false, reason: 'The WhatsApp reply is longer than 1,000 characters' };
  const own = new Set(input.customerShipments.map((s) => s.ref));
  const foreign = data.referencedShipmentRefs.filter((r) => !own.has(r));
  // Someone else's shipment, a complaint or a request for a person: a person answers (06 §10).
  if (foreign.length > 0) {
    return {
      ok: true,
      data: {
        ...data,
        referencedShipmentRefs: data.referencedShipmentRefs.filter((r) => own.has(r)),
        needsHandover: true,
        handoverReason: 'Asked about a shipment that is not theirs',
      },
    };
  }
  if ((data.intent === 'complaint' || data.intent === 'human_request') && !data.needsHandover) {
    return {
      ok: true,
      data: {
        ...data,
        needsHandover: true,
        handoverReason: data.intent === 'complaint' ? 'Complaint' : 'Asked for a person',
      },
    };
  }
  return { ok: true, data };
}
