import {
  checkKnowledgeAnswer,
  checkKnowledgeQuery,
  checkLocations,
  checkOcr,
  checkPaymentReply,
  checkReminderDraft,
  checkRuleProposal,
  checkTenderCover,
  checkTenderMapping,
} from './back-office-checks';
import { checkBriefDraft, checkChaseDraft, checkOwnerReply, checkReportNarrative } from './chief-checks';
import { checkCorrectionDraft, checkExtraction, checkIdentification } from './document-checks';
import { quoteFound, valueInQuote } from './evidence';
import { checkChargeCodes, checkInvoiceExtraction, checkSupplierQuery } from './invoice-checks';
import type { PromptInput, PromptKey, PromptOutput } from './prompts/definitions';
import {
  checkQuestionDraft,
  checkQuoteExtraction,
  checkQuoteReply,
  checkRateObservations,
  checkRateReply,
  checkAdvisory,
  checkRateRequest,
} from './quote-checks';
import { checkConciergeReply, checkFollowupDraft, checkQuoteOutcome } from './sales-checks';
import { checkMilestones } from './tracking-checks';
import { fromModelBox } from '@marsa/core/xray';

// Prompt-specific post-validation (06-ai-layer §6 step 10). A hook may clean the output (drop what is
// not grounded), compute the combined confidence, or reject the answer (which triggers one repair).

export type PostValidation<T> = { ok: true; data: T; confidence: number } | { ok: false; reason: string };

type Hook<K extends PromptKey> = (
  data: PromptOutput<K>,
  input: PromptInput<K>,
  now: Date,
) => PostValidation<PromptOutput<K>>;

const HOOKS: { [K in PromptKey]: Hook<K> } = {
  // Only the keys asked for, each once; a box that is not a box on the 0–1000 grid becomes "not found".
  'document.locate_fields': (data, input) => {
    const order = input.fields.map((f) => f.key);
    const rotated = new Set(data.rotatedPages);
    const asked = new Set(order);
    const seen = new Set<string>();
    const fields = data.fields
      .filter((f) => asked.has(f.key) && !seen.has(f.key) && (seen.add(f.key), true))
      // A box on a sideways page lands measurably off (eval case 005): not shown rather than misplaced.
      .map((f) =>
        f.box && fromModelBox(f.box) && !rotated.has(f.page ?? 1) ? f : { ...f, box: null, confidence: 0 },
      )
      .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const found = fields.filter((f) => f.box);
    return {
      ok: true,
      data: { rotatedPages: data.rotatedPages, fields },
      confidence: found.length ? Math.min(...found.map((f) => f.confidence)) : 0,
    };
  },
  'tracking.extract_milestones': (data, input) => checkMilestones(data, input),
  'message.classify': (data, input) => {
    const source = `${input.subject ?? ''}\n${input.bodyText}`;
    // A reference must come from the message: its quote is in the text and its value in its quote.
    const references = data.references.filter(
      (r) => quoteFound(source, r.quote) && valueInQuote(r.value, r.quote),
    );
    return { ok: true, data: { ...data, references }, confidence: data.confidence };
  },
  // 06 §10 post-check: an id that is not one of the candidates becomes null (never a guess outside them).
  'message.link_shipment': (data, input) => {
    const known = data.shipmentId !== null && input.candidates.some((c) => c.shipmentId === data.shipmentId);
    return known
      ? { ok: true, data, confidence: data.confidence }
      : {
          ok: true,
          data: { ...data, shipmentId: null },
          confidence: data.shipmentId === null ? data.confidence : 0,
        };
  },
  'document.identify_type': (data, input) => checkIdentification(data, input.pageCount),
  'document.extract.bill_of_lading': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.air_waybill': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.commercial_invoice': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.packing_list': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.certificate_of_origin': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.arrival_notice': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'document.extract.delivery_order': (data, input, now) => ({
    ok: true,
    ...checkExtraction(input.docType, data, now),
  }),
  'mismatch.draft_correction': (data, input) => {
    const guard = checkCorrectionDraft(data, input);
    return guard.ok ? { ok: true, data, confidence: 1 } : guard;
  },
  'invoice.extract': (data, input, now) => ({ ok: true, ...checkInvoiceExtraction(data, input, now) }),
  'invoice.map_charge_codes': (data, input) => ({ ok: true, ...checkChargeCodes(data, input) }),
  'invoice.draft_supplier_query': (data, input) => {
    const guard = checkSupplierQuery(data, input);
    return guard.ok ? { ok: true, data, confidence: 1 } : guard;
  },
  'chase.draft': (data, input) => {
    const checked = checkChaseDraft(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: 1 } : checked;
  },
  'brief.write': (data, input) => ({ ok: true, data: checkBriefDraft(data, input), confidence: 1 }),
  'brief.parse_owner_reply': (data, input) => {
    const checked = checkOwnerReply(data, input);
    return { ok: true, data: checked, confidence: checked.confidence };
  },
  'report.write_narrative': (data, input) => {
    const guard = checkReportNarrative(data, input);
    return guard.ok ? { ok: true, data, confidence: 1 } : guard;
  },
  'quote.extract_request': (data, input, now) => ({ ok: true, ...checkQuoteExtraction(data, input, now) }),
  'quote.draft_question': (data, input) => {
    const guard = checkQuestionDraft(data, input);
    return guard.ok
      ? { ok: true, data: input.channel === 'whatsapp' ? { ...data, subject: null } : data, confidence: 1 }
      : guard;
  },
  'quote.draft_reply': (data, input) => {
    const guard = checkQuoteReply(data, input);
    return guard.ok
      ? { ok: true, data: input.channel === 'whatsapp' ? { ...data, subject: null } : data, confidence: 1 }
      : guard;
  },
  'rates.draft_request': (data, input) => {
    const guard = checkRateRequest(data, input);
    return guard.ok ? { ok: true, data, confidence: 1 } : guard;
  },
  'rates.parse_reply': (data, input, now) => ({ ok: true, ...checkRateReply(data, input, now) }),
  'advisory.extract': (data, input, now) => ({ ok: true, ...checkAdvisory(data, input, now) }),
  'rates.extract_observations': (data, input, now) => ({
    ok: true,
    ...checkRateObservations(data, input, now),
  }),
  'followup.draft': (data, input) => {
    const checked = checkFollowupDraft(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: 1 } : checked;
  },
  'quote.classify_outcome': (data, input) => ({ ok: true, ...checkQuoteOutcome(data, input) }),
  'concierge.reply': (data, input) => {
    const checked = checkConciergeReply(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: checked.data.confidence } : checked;
  },
  'reminder.draft': (data, input) => {
    const checked = checkReminderDraft(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: 1 } : checked;
  },
  'payment.read_reply': (data, input) => ({ ok: true, ...checkPaymentReply(data, input) }),
  'tender.map_columns': (data, input) => checkTenderMapping(data, input),
  'tender.normalize_locations': (data, input) => ({ ok: true, ...checkLocations(data, input) }),
  'tender.draft_cover': (data, input) => {
    const checked = checkTenderCover(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: 1 } : checked;
  },
  'knowledge.rewrite_query': (data, input) => ({
    ok: true,
    data: checkKnowledgeQuery(data, input),
    confidence: 1,
  }),
  'knowledge.answer': (data, input) => {
    const checked = checkKnowledgeAnswer(data, input);
    return checked.ok
      ? { ok: true, data: checked.data, confidence: checked.data.grounded ? 1 : 0.5 }
      : checked;
  },
  'memory.propose_rule': (data, input) => ({ ok: true, data: checkRuleProposal(data, input), confidence: 1 }),
  'document.ocr_text': (data, input) => {
    const checked = checkOcr(data, input);
    return checked.ok ? { ok: true, data: checked.data, confidence: 1 } : checked;
  },
};

export function postValidate<K extends PromptKey>(
  key: K,
  data: PromptOutput<K>,
  input: PromptInput<K>,
  now: Date,
): PostValidation<PromptOutput<K>> {
  return (HOOKS[key] as Hook<K>)(data, input, now);
}
