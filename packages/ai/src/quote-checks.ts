import type { z } from 'zod';
import type { AdvisoryExtraction, AdvisoryExtractInput } from './schemas/advisory';
import { fieldsAt } from './document-checks';
import { checkField, dayCountsIn, numbersIn, overallConfidence, quoteFound } from './evidence';
import type {
  QuestionDraft,
  QuestionInput,
  QuoteExtractInput,
  QuoteReplyDraft,
  QuoteReplyInput,
  QuoteRequestExtraction,
  RateObservationsExtraction,
  RateObservationsInput,
  RateReplyInput,
  RateReplyParse,
  RateRequestDraft,
  RateRequestInput,
} from './schemas/quotes';

// Post-checks of the Pricing and Procurement prompts (06 §6 step 10, §8, §4.6 number guard): extracted
// values must be grounded in the message (an ungrounded number loses its confidence), and drafts may only
// state numbers that code supplied.

type Guard = { ok: true } | { ok: false; reason: string };

function numberGuard(written: string, given: string): Guard {
  const allowed = new Set(numbersIn(given));
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length
    ? { ok: false, reason: `Numbers not in the input: ${[...new Set(unknown)].join(', ')}` }
    : { ok: true };
}

const UNIT_WORDS: Record<'cm' | 'm' | 'in', RegExp> = {
  cm: /cm|centimet|سم|سنتيمتر/i,
  m: /(^|[\d\s])m\b|metre|meter|متر/i,
  in: /(^|[\d\s])in\b|inch|"|بوصة|إنش/i,
};

const quoteFoundIn = (source: string, quote: string) => quote !== '' && quoteFound(source, quote);

/** Fields whose values are words the model chose (an enum), not text from the message. */
const CHOSEN = new Set(['mode', 'serviceScope', 'isHazardous', 'temperatureControlled', 'grossWeightUnit']);
/** The fields pricing depends on (10-testing §4.3: origin, destination, pieces, dimensions, weight, ready date, hazardous). */
const CRITICAL = [
  'mode',
  'origin',
  'destination',
  'pieces',
  'grossWeight',
  'dimensions.*.l',
  'dimensions.*.w',
  'dimensions.*.h',
  'dimensions.*.qty',
  'containers.*.count',
  'readyDate',
];
const PATHS = [
  ...CRITICAL,
  'serviceScope',
  'incoterm',
  'packageType',
  'grossWeightUnit',
  'volumeCbm',
  'containers.*.type',
  'commodity',
  'isHazardous',
  'unNumber',
  'temperatureControlled',
];

/**
 * Grounds every extracted value in the message: the evidence must be found in the text and a number in
 * its evidence (06 §8.2). A ready date is a resolved ISO date (or "asap") with the words as evidence.
 * Returns the extraction's confidence: the minimum over the critical fields that have a value.
 */
export function checkQuoteExtraction(
  data: z.infer<typeof QuoteRequestExtraction>,
  input: z.input<typeof QuoteExtractInput>,
  now: Date,
): { data: z.infer<typeof QuoteRequestExtraction>; confidence: number } {
  const copy = structuredClone(data);
  const sourceText = [input.subject ?? '', input.bodyText, input.attachmentsText ?? ''].join('\n');
  for (const path of PATHS) {
    for (const f of fieldsAt(copy, path)) {
      if (f.value === null) continue;
      if (CHOSEN.has(path.split('.')[0]!)) continue;
      if (path === 'readyDate') {
        const ok = f.value === 'asap' || /^\d{4}-\d{2}-\d{2}$/.test(String(f.value));
        const checked = checkField({ ...f, value: 'grounded' }, { sourceText, now });
        // The words ("Thursday") are the evidence, the value a resolved date: only the quote is checked.
        f.confidence = ok
          ? checked.flags.includes('evidence_not_found')
            ? f.confidence * 0.5
            : f.confidence
          : 0;
        continue;
      }
      f.confidence = checkField(f, { sourceText, now }).confidence;
    }
  }
  // A unit the customer did not write is not read into the message: code assumes cm (03 §5.1).
  for (const d of copy.dimensions) {
    const q = d.unit.source.quote ?? '';
    if (d.unit.value !== null && !(quoteFoundIn(sourceText, q) && UNIT_WORDS[d.unit.value].test(q))) {
      d.unit = { value: null, confidence: 0, source: { quote: null, page: null } };
    }
  }
  // UN numbers as "UN" and four digits, however written ("1266", "UN 1266").
  const un = copy.unNumber.value?.replace(/\s/g, '').toUpperCase().replace(/^UN/, '');
  if (un !== undefined) copy.unNumber.value = /^\d{4}$/.test(un) ? `UN${un}` : copy.unNumber.value;
  if (!copy.isQuoteRequest) return { data: copy, confidence: 0.9 };
  const critical = CRITICAL.flatMap((p) => fieldsAt(copy, p)).filter((f) => f.value !== null);
  return {
    data: copy,
    confidence: critical.length ? overallConfidence(critical.map((f) => f.confidence)) : 0.5,
  };
}

export function checkQuestionDraft(
  data: z.infer<typeof QuestionDraft>,
  input: z.input<typeof QuestionInput>,
): Guard {
  const given = [
    input.customer.name,
    input.customer.contactName ?? '',
    input.requestSummary,
    input.originalSubject ?? '',
    input.originalMessageExcerpt,
    input.signature,
    ...input.missingInfo.flatMap((m) => [m.field, m.why]),
  ].join(' ');
  return numberGuard(`${data.subject ?? ''}\n${data.body}`, given);
}

/**
 * The quote reply: every number from the input (prices, dates, transit, weights), the options it names
 * among those given, and nothing about cost or margin (02 §3.6 step 12, 06 §10).
 */
/**
 * Each price stays with its option: a line that names one option ("Option B") must not carry another
 * option's total (the number guard alone only checks that the number exists somewhere).
 */
export function mismatchedTotal(
  body: string,
  options: Array<{ label: string; sellTotal: string }>,
): string | null {
  const byLetter = new Map(
    options.flatMap((o) => {
      const letter = /^Option ([A-Z])\b/.exec(o.label)?.[1];
      const amount = /[\d][\d,.]*/.exec(o.sellTotal)?.[0];
      return letter && amount ? [[letter, amount] as const] : [];
    }),
  );
  for (const line of body.split('\n')) {
    // "Option A or B", "Options A and B": the line is about several options.
    if (/\bOptions?\s+[A-Z]\s*(?:or|and|,|\/|&)\s*[A-Z]\b/.test(line)) continue;
    const named = [...new Set([...line.matchAll(/\bOption ([A-Z])\b/g)].map((m) => m[1]!))];
    if (named.length !== 1 || !byLetter.has(named[0]!)) continue;
    for (const [letter, amount] of byLetter) {
      if (
        letter !== named[0] &&
        amount !== byLetter.get(named[0]!) &&
        new RegExp(`(^|[^\\d,.])${amount.replace(/[.,]/g, '\\$&')}($|[^\\d])`).test(line)
      )
        return `Option ${letter}'s price is written next to option ${named[0]}`;
    }
  }
  return null;
}

export function checkQuoteReply(
  data: z.infer<typeof QuoteReplyDraft>,
  input: z.input<typeof QuoteReplyInput>,
): Guard {
  const given = [
    input.customer.name,
    input.customer.contactName ?? '',
    input.request,
    input.validUntil,
    input.originalSubject ?? '',
    input.originalMessageExcerpt,
    input.signature,
    ...input.assumptions,
    ...input.missingInfo,
    ...input.styleRules,
    ...input.options.flatMap((o) => [
      o.label,
      o.routing,
      o.transitDays ?? '',
      o.sellTotal,
      ...o.keyInclusions,
      ...o.keyExclusions,
    ]),
  ].join(' ');
  const guard = numberGuard(`${data.subject ?? ''}\n${data.body}`, given);
  if (!guard.ok) return guard;
  const labels = new Set(input.options.map((o) => o.label));
  const unknown = data.usedOptionLabels.filter((l) => !labels.has(l));
  if (unknown.length) return { ok: false, reason: `Options not in the input: ${unknown.join(', ')}` };
  const swapped = mismatchedTotal(data.body, input.options);
  if (swapped) return { ok: false, reason: swapped };
  if (/\b(cost|margin|markup|buy rate)\b/i.test(data.body)) {
    return { ok: false, reason: 'The reply mentions cost or margin' };
  }
  if (input.channel === 'whatsapp' && data.body.length > 1000) {
    return { ok: false, reason: 'The WhatsApp reply is longer than 1,000 characters' };
  }
  return { ok: true };
}

export function checkRateRequest(
  data: z.infer<typeof RateRequestDraft>,
  input: z.input<typeof RateRequestInput>,
): Guard {
  if (!data.subject.includes(input.requestRef)) {
    return { ok: false, reason: `The subject must include ${input.requestRef}` };
  }
  const given = [
    input.partner.name,
    input.partner.contactName ?? '',
    input.lane.origin,
    input.lane.destination,
    input.lane.scope,
    input.cargo,
    input.service,
    ...input.facts.map((f) => `${f.label} ${f.value}`),
    ...input.ask,
    input.deadline,
    input.requestRef,
    input.signature,
  ].join(' ');
  return numberGuard(`${data.subject}\n${data.body}`, given);
}

/**
 * A partner's reply: amounts must be found in the reply (body or attachments); a line whose amount is
 * not there is dropped, an ungrounded total loses its confidence. Out-of-office replies quote nothing.
 */
export function checkRateReply(
  data: z.infer<typeof RateReplyParse>,
  input: z.input<typeof RateReplyInput>,
  now: Date,
): { data: z.infer<typeof RateReplyParse>; confidence: number } {
  const copy = structuredClone(data);
  // A screenshot has no text of its own to search: like a scan, only the value-in-quote check applies.
  const written = [input.reply.subject ?? '', input.reply.bodyText, input.attachmentsText ?? ''].join('\n');
  const sourceText = input.hasImage && written.trim().length < 20 ? null : written;
  copy.lines = copy.lines.filter(
    (l) => l.amount.value === null || checkField(l.amount, { sourceText, now }).flags.length === 0,
  );
  for (const path of ['total', 'transitDays', 'currency', 'validUntil', 'freeDays']) {
    for (const f of fieldsAt(copy, path)) {
      if (f.value !== null) f.confidence = checkField(f, { sourceText, now }).confidence;
    }
  }
  // A transit time or free days the reply does not show is "not stated", never a guess (B252). Days
  // written as a word ("يومان", "two days") are shown: the quote holds that count.
  for (const key of ['transitDays', 'freeDays'] as const) {
    const f = copy[key];
    if (f.value === null) continue;
    const flags = checkField(f, { sourceText, now }).flags.filter(
      (flag) =>
        flag !== 'value_not_in_quote' || !dayCountsIn(f.source.quote ?? '').includes(f.value as number),
    );
    if (flags.length > 0) copy[key] = { value: null, confidence: 0, source: { quote: null, page: null } };
  }
  // A validity caps how long our quote may stay valid: one the reply does not show is "not stated".
  if (copy.validUntil.value !== null) {
    const checked = checkField(copy.validUntil, { sourceText, validator: 'date', now });
    if (checked.flags.includes('evidence_not_found'))
      copy.validUntil = { value: null, confidence: 0, source: { quote: null, page: null } };
  }
  // "Local charges included" takes the company's own THC and documents off the quote: kept only when the
  // supplier's words say so (B252), never read from silence.
  const lc = copy.localChargesIncluded;
  if (lc.value === true) {
    const said = lc.source.quote ?? '';
    const words = /includ|inclusive|\bincl\b|all[\s-]?in/i.test(said);
    if (!words || (sourceText !== null && !quoteFound(sourceText, said)))
      copy.localChargesIncluded = { value: null, confidence: 0, source: { quote: null, page: null } };
  }
  // No total: the currency is the lines' own when they all share one.
  const lineCurrencies = [...new Set(copy.lines.map((l) => l.currency.value?.toUpperCase()).filter(Boolean))];
  if (copy.currency.value === null && lineCurrencies.length === 1) {
    const from = copy.lines.find((l) => l.currency.value)!.currency;
    copy.currency = { ...from, value: lineCurrencies[0]! };
  }
  if (copy.isOutOfOffice) {
    copy.quoted = false;
    copy.lines = [];
  }
  // Code totals the lines (B252): with every kept line grounded in the reply, a missing total is no doubt.
  // Without lines or a total there is nothing priced, and the fast tier's answer is checked again.
  const groundedLines = copy.lines.filter((l) => l.amount.value !== null);
  const confidence = copy.quoted
    ? Math.min(
        copy.confidence,
        copy.total.value !== null
          ? copy.total.confidence
          : groundedLines.length
            ? Math.min(...groundedLines.map((l) => l.amount.confidence))
            : 0.5,
      )
    : copy.confidence;
  return { data: copy, confidence: Math.round(confidence * 1000) / 1000 };
}

/**
 * rates.extract_observations (M14): every price, place, currency and date is checked against the email and
 * its attachments (06 §8.2). An observation keeps the lowest confidence of the fields pricing needs, so an
 * ungrounded price drops below "accepted" and is shown but never used. Out-of-office text and an answer
 * that says there are no prices carry no observations. The call's confidence is the lowest observation's.
 */
export function checkRateObservations(
  data: z.infer<typeof RateObservationsExtraction>,
  input: z.input<typeof RateObservationsInput>,
  now: Date,
): { data: z.infer<typeof RateObservationsExtraction>; confidence: number } {
  const copy = structuredClone(data);
  const sourceText = [input.subject ?? '', input.bodyText, input.attachmentsText ?? ''].join('\n');
  copy.observations = copy.hasPrices ? copy.observations.slice(0, 40) : [];
  for (const o of copy.observations) {
    for (const key of ['price', 'currency', 'origin', 'destination'] as const)
      if (o[key].value !== null) o[key].confidence = checkField(o[key], { sourceText, now }).confidence;
    // A validity extends how long a remembered price may be used: one the email does not show is dropped.
    if (o.validTo.value !== null) {
      const checked = checkField(o.validTo, { sourceText, validator: 'date', now });
      if (checked.flags.includes('evidence_not_found'))
        o.validTo = { value: null, confidence: 0, source: { quote: null, page: null } };
      else o.validTo.confidence = checked.confidence;
    }
    o.confidence =
      Math.round(
        Math.min(
          o.confidence,
          o.price.confidence,
          o.currency.confidence,
          o.origin.confidence,
          o.destination.confidence,
        ) * 1000,
      ) / 1000;
  }
  const confidence = copy.observations.length
    ? Math.min(copy.confidence, ...copy.observations.map((o) => o.confidence))
    : copy.confidence;
  return { data: copy, confidence: Math.round(confidence * 1000) / 1000 };
}

/**
 * A carrier advisory (M16, B264): an amount not found in the advisory's text is "not stated", never kept;
 * a date without support loses its confidence. Code matches only what is left.
 */
export function checkAdvisory(
  data: z.infer<typeof AdvisoryExtraction>,
  input: z.input<typeof AdvisoryExtractInput>,
  now: Date,
): { data: z.infer<typeof AdvisoryExtraction>; confidence: number } {
  const copy = structuredClone(data);
  const nothing = { value: null, confidence: 0, source: { quote: null, page: null } };
  // A scanned PDF has no text of its own (the model read the page): like a screenshot, only the
  // value-in-quote check applies, never a search of the filename.
  const written = [input.text, input.attachmentsText ?? ''].join('\n');
  const sourceText = written.trim().length < 40 ? null : [input.subject ?? '', written].join('\n');
  // A date is a real YYYY-MM-DD or nothing ("TBA", "immediately" are not dates to store).
  const isDate = (v: string | null) =>
    v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
  for (const item of copy.items) {
    if (item.amount.value !== null && checkField(item.amount, { sourceText, now }).flags.length > 0) {
      item.amount = { ...nothing };
      item.currency = { ...nothing };
    }
    // The currency as the advisory writes it, next to the amount or anywhere in it.
    const code = item.currency.value?.toUpperCase() ?? null;
    if (code !== null && !/^[A-Z]{3}$/.test(code)) {
      item.amount = { ...nothing };
      item.currency = { ...nothing };
    } else if (
      code &&
      sourceText !== null &&
      !new RegExp(`\\b${code}\\b|${code === 'USD' ? '\\$|US\\$' : code === 'EUR' ? '€' : code}`, 'i').test(
        `${item.amount.source.quote ?? ''}\n${sourceText}`,
      )
    ) {
      item.amount = { ...nothing };
      item.currency = { ...nothing };
    }
    if (!isDate(item.effectiveDate.value)) item.effectiveDate = { ...nothing };
    else item.effectiveDate.confidence = checkField(item.effectiveDate, { sourceText, now }).confidence;
  }
  for (const key of ['advisoryDate', 'effectiveDate'] as const)
    if (!isDate(copy[key].value)) copy[key] = { ...nothing };
  for (const key of ['advisoryDate', 'effectiveDate', 'carrier'] as const) {
    const f = copy[key];
    if (f.value !== null) f.confidence = checkField(f, { sourceText, now }).confidence;
  }
  // Several amounts for one surcharge "per container" (a table by size or type read without the size):
  // adding them up would overcharge, so their basis becomes unknown and the impact is not computed.
  const keyOf = (i: (typeof copy.items)[number]) =>
    JSON.stringify([
      i.description.value?.toLowerCase(),
      i.basis.value,
      [...i.ports].sort(),
      [...i.cargoTypes].sort(),
    ]);
  const amounts = new Map<string, Set<number>>();
  for (const i of copy.items)
    if (i.change === 'surcharge' && i.amount.value !== null)
      amounts.set(keyOf(i), (amounts.get(keyOf(i)) ?? new Set()).add(i.amount.value));
  for (const i of copy.items)
    if (i.change === 'surcharge' && (amounts.get(keyOf(i))?.size ?? 0) > 1)
      i.basis = { ...i.basis, value: 'unknown', confidence: 0 };
  if (!copy.isAdvisory) copy.items = [];
  return { data: copy, confidence: copy.confidence };
}
