import type { Mode, RateUnit } from '@marsa/core/enums';
import { afterGreeting, otherRoutesLine, repeatLine } from '@marsa/core/quotes';
import { draftLanguage } from '@marsa/core/drafts';
import { createHash } from 'node:crypto';
import { callAi, type AiRuntime, type PromptInput, type PromptOutput } from '@marsa/ai';
import {
  airChargeable,
  buildOptions,
  containerLegs,
  containerSizeKey,
  doorScopeNotes,
  lclChargeable,
  laneRates,
  floorFor,
  convertMinor,
  marginRulesIn,
  presentOptions,
  payloadWarning,
  prepareRequest,
  PricingError,
  quoteChecks,
  quoteValidUntil,
  roadChargeable,
  type MarginRule,
  type PreparedRequest,
  dgDetailsIn,
  supplierNeeds,
  type DgDetails,
  type PricingRequest,
  type QuoteCheck,
  type QuoteOption,
  type RequestFacts,
} from '@marsa/core/freight';
import { formatMoney, formatNumber } from '@marsa/core/format';
import type { StepRef } from '@marsa/core/live';
import {
  chargeableLabel,
  checksLabel,
  foundCargoLabel,
  quoteReadyLabel,
  ratesLabel,
  readingLabel,
} from '@marsa/core/step-labels';
import { LOCATION_GROUPS, laneDirection, resolveLocation, routesIn } from '@marsa/core/locations';
import { quotePreferences } from '@marsa/core/memory';
import type { Rules } from '@marsa/core/rules';
import {
  laneObservations,
  memoryBanner,
  memoryContextLines,
  observationPrice,
  observationRate,
  pricingObservation,
  quoteNumberIn,
  reachesCrew,
  shortDay,
} from '@marsa/core/rate-memory';
import { aiThresholds, DEFAULT_AI_THRESHOLDS } from '@marsa/core/thresholds';
import { addDays, localDateString, weekdayOf } from '@marsa/core/time';
import {
  inboxRepo,
  memoryRepo,
  organizationsRepo,
  pricingRepo,
  quotesRepo,
  rateMemoryRepo,
  readOnlyTransaction,
  tenantsRepo,
  usersRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { attachmentText } from '../shared/attachments';
import { crewTask, type CrewTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Pricing Officer (02 §3.6): a quote request becomes a priced draft reply waiting for a person. The AI
// reads the request (with evidence) and words the reply; code converts units, resolves places, prices from
// the tenant's own rates, local charges and margin rules (D1–D3), checks the result, and proposes a
// `send_quote` approval. Nothing is sent from here.

export interface PricingDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
  /** Queues follow-up work (the Procurement Officer's rate requests). */
  send?: (job: 'rates.request', payload: Record<string, unknown>) => Promise<void>;
  /** Attachments of the request (a packing list) are read from here for the extraction. */
  storage?: FileStorage;
  /** The Live trace of this run (FEATURES-WOW §0): opened once the quote exists. */
  trace?: { task: CrewTask | null };
}

export type PricingOutcome =
  | { kind: 'not_found' | 'not_a_request'; quoteId: string | null }
  | { kind: 'exists'; quoteId: string }
  | { kind: 'asked_customer'; quoteId: string; approvalId: string }
  | { kind: 'handed_to_person'; quoteId: string; reason: string }
  | { kind: 'needs_rates'; quoteId: string; note: string | null }
  | { kind: 'drafted'; quoteId: string; approvalId: string }
  | { kind: 'dry_run'; quoteId: null; result: DryRunResult };

type Extraction = PromptOutput<'quote.extract_request'>;

const v = <T>(f: { value: T | null }) => f.value;

const MODE_SHORT: Record<PricingRequest['mode'], string> = {
  air: 'Air',
  sea_fcl: 'Sea FCL',
  sea_lcl: 'Sea LCL',
  road: 'Road',
};

/** The phrases of the request the crew used (the evidence quotes), for the trace and the replay. */
function requestRefs(e: Extraction, messageId: string): StepRef[] {
  const fields = {
    mode: e.mode,
    origin: e.origin,
    destination: e.destination,
    pieces: e.pieces,
    packageType: e.packageType,
    grossWeight: e.grossWeight,
    volumeCbm: e.volumeCbm,
    commodity: e.commodity,
    readyDate: e.readyDate,
    incoterm: e.incoterm,
  };
  const refs: StepRef[] = [];
  for (const [field, f] of Object.entries(fields)) {
    if (f.value === null || !f.source.quote) continue;
    refs.push({ kind: 'quote', source: 'message', id: messageId, field, text: f.source.quote });
  }
  e.dimensions.forEach((d, i) => {
    if (d.l.source.quote)
      refs.push({
        kind: 'quote',
        source: 'message',
        id: messageId,
        field: `dimensions.${i}`,
        text: d.l.source.quote,
      });
  });
  return refs;
}

/** The extraction's values, as the request normaliser takes them. */
export function factsOf(e: Extraction): RequestFacts {
  return {
    mode: v(e.mode),
    origin: v(e.origin),
    destination: v(e.destination),
    incoterm: v(e.incoterm),
    pieces: v(e.pieces),
    dimensions: e.dimensions.map((d) => ({
      l: v(d.l),
      w: v(d.w),
      h: v(d.h),
      unit: v(d.unit),
      qty: v(d.qty),
    })),
    grossWeight: v(e.grossWeight),
    grossWeightUnit: v(e.grossWeightUnit),
    grossWeightIsPerPiece: e.grossWeightIsPerPiece,
    volumeCbm: v(e.volumeCbm),
    containers: e.containers.map((c) => ({ type: v(c.type), count: v(c.count) })),
    isHazardous: v(e.isHazardous),
    temperatureControlled: v(e.temperatureControlled),
    unNumber: e.unNumber.value,
    readyDate: v(e.readyDate),
  };
}

const DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
/** "Thu 29 Oct" for a YYYY-MM-DD date. */
export const dayText = (date: string) => DAY.format(new Date(`${date}T00:00:00Z`)).replace(',', '');

/** The questions of the code's own Arabic draft (when the AI's draft is not usable). */
const MISSING_AR: Record<string, string> = {
  'transport mode': 'طريقة الشحن (جوي أو بحري أو بري)',
  origin: 'مكان الاستلام',
  destination: 'مكان التسليم',
  'number of pieces': 'عدد القطع',
  'container type and number': 'نوع الحاويات وعددها',
  'container type': 'نوع الحاوية',
  'total weight': 'الوزن الإجمالي',
  'dimensions of each piece': 'أبعاد كل قطعة',
};

/** The payload table's container types by rate unit. */
const PAYLOAD_TYPE: Partial<Record<string, string>> = { per_20: '20GP', per_40: '40GP', per_40hc: '40HC' };

const MODE_TEXT = {
  air: 'Air freight',
  sea_fcl: 'Sea freight (FCL)',
  sea_lcl: 'Sea freight (LCL)',
  road: 'Road freight',
} as const;

/**
 * Weights, sizes and counts the message does not support (below the "review" confidence, 06 §8.3: an
 * invented "500 kg" scores ~0.35) are treated as not given, so the customer is asked instead of the
 * number being priced (02 §3.6 edge case 1; rule 2).
 */
export function withoutUngrounded(e: Extraction): Extraction {
  const floor = DEFAULT_AI_THRESHOLDS.review;
  const clear = <T extends { value: unknown; confidence: number }>(f: T): T =>
    f.value !== null && f.confidence < floor ? { ...f, value: null } : f;
  return {
    ...e,
    pieces: clear(e.pieces),
    grossWeight: clear(e.grossWeight),
    volumeCbm: clear(e.volumeCbm),
    dimensions: e.dimensions.map((d) => ({
      ...d,
      l: clear(d.l),
      w: clear(d.w),
      h: clear(d.h),
      qty: clear(d.qty),
    })),
    containers: e.containers.map((c) => ({ ...c, count: clear(c.count) })),
  };
}

/** The chargeable quantity for the mode, with the check line (02 §3.6 step 5). */
export function chargeableFor(
  req: PricingRequest,
  rules: Rules,
): {
  qty: number;
  containers: number;
  containerSizes: Array<{ size: string; count: number }>;
  volumeCbm: number;
  formula: string;
  chargeableKg: number | null;
  /** The kilograms per-kg charges are priced on: chargeable by air and road, gross by sea (B150). */
  chargeKg: number | null;
} {
  if (req.mode === 'sea_fcl') {
    const count = req.containers.reduce((s, c) => s + c.count, 0);
    const what = req.containers.map((c) => `${c.count} × ${c.type}`).join(' + ');
    const containerSizes = req.containers.flatMap((c) => {
      const size = containerSizeKey(c.unit);
      return size ? [{ size, count: c.count }] : [];
    });
    return {
      qty: count,
      containers: count,
      containerSizes,
      volumeCbm: 0,
      formula: what,
      chargeableKg: null,
      chargeKg: req.grossKg,
    };
  }
  if (req.mode === 'sea_lcl') {
    const lcl = lclChargeable({
      grossKg: req.grossKg ?? 0,
      pieces: req.pieces,
      ...(req.volumeCbm !== null && req.pieces.length === 0 ? { volumeCbm: req.volumeCbm } : {}),
    });
    return {
      qty: lcl.revenueTons,
      containers: 0,
      containerSizes: [],
      volumeCbm: lcl.volumeCbm,
      formula: lcl.formula,
      chargeableKg: null,
      chargeKg: req.grossKg,
    };
  }
  const calc = req.mode === 'air' ? airChargeable : roadChargeable;
  const divisor =
    req.mode === 'air' ? rules.pricing.airVolumetricDivisor : rules.pricing.roadVolumetricDivisor;
  const c = calc({ grossKg: req.grossKg ?? 0, pieces: req.pieces, divisor });
  // Road: kilograms here; a rate priced per truck charges one truck (core `costLines`).
  return {
    qty: c.chargeableKg,
    containers: 0,
    containerSizes: [],
    volumeCbm: c.volumeCbm,
    formula: c.formula,
    chargeableKg: c.chargeableKg,
    chargeKg: c.chargeableKg,
  };
}

/** "Air freight DXB → Frankfurt, 3 pallets 120 × 80 × 100 cm, 420 kg (480 kg chargeable), ready Thu 29 Oct". */
function requestSummary(req: PricingRequest, e: Extraction, chargeableKg: number | null): string {
  const pieces = req.pieces.map((p) => `${p.qty} × ${p.l} × ${p.w} × ${p.h} ${p.unit ?? 'cm'}`).join(' + ');
  const parts = [
    `${MODE_TEXT[req.mode]} ${v(e.origin) ?? req.originCode} → ${v(e.destination) ?? req.destinationCode}`,
    req.containers.length ? req.containers.map((c) => `${c.count} × ${c.type}`).join(' + ') : null,
    pieces || null,
    req.grossKg !== null
      ? `${formatNumber(req.grossKg)} kg${chargeableKg !== null && chargeableKg !== req.grossKg ? ` (${formatNumber(chargeableKg)} kg chargeable)` : ''}`
      : null,
    v(e.commodity),
    `ready ${dayText(req.readyDate)}`,
  ];
  return parts.filter(Boolean).join(', ');
}

/** A request's mode as the customer would say it (B282). */
const REQUEST_MODE_WORDS: Record<Mode, string> = {
  air: 'air freight',
  sea_fcl: 'sea freight, FCL',
  sea_lcl: 'sea freight, LCL',
  road: 'road freight',
};

export async function priceQuoteRequest(
  deps: PricingDeps,
  input: { messageId: string; dryRun?: boolean; answerMessageId?: string },
): Promise<PricingOutcome> {
  // The shadow run's dry run (M14): priced as the pipeline would, inside a read-only transaction.
  if (input.dryRun) return { kind: 'dry_run', quoteId: null, result: await dryRunQuote(deps, input) };
  const trace = deps.trace ?? { task: null };
  try {
    const outcome = await priceRequest({ ...deps, trace }, input);
    await closeTrace(trace.task, outcome);
    return outcome;
  } catch (error) {
    await trace.task?.failed();
    throw error;
  }
}

/** How a pricing run that did not end in a drafted quote shows on Live (a draft ends in proposeQuote). */
async function closeTrace(task: CrewTask | null, outcome: PricingOutcome): Promise<void> {
  if (!task) return;
  if (outcome.kind === 'asked_customer')
    await task.waiting(outcome.approvalId, 'Asked the customer for the missing details');
  else if (outcome.kind === 'handed_to_person') await task.done(`Handed to a person · ${outcome.reason}`);
  else if (outcome.kind === 'needs_rates') await task.done('Asked partners for rates');
  else if (outcome.kind === 'not_a_request') await task.done('Not a quote request');
}

async function priceRequest(
  deps: PricingDeps & { trace: { task: CrewTask | null } },
  input: { messageId: string; answerMessageId?: string },
): Promise<PricingOutcome> {
  const { scope, rules, now } = deps;
  const message = await inboxRepo.getForProcessing(scope, input.messageId);
  if (!message) return { kind: 'not_found', quoteId: null };
  // A past email (M14) is never priced for real: only the shadow run's dry run reads it.
  if (!reachesCrew(message.source)) return { kind: 'not_a_request', quoteId: null };
  const existing = await quotesRepo.quoteForMessage(scope, message.id);
  // The customer's answer to the missing-details question (B257): the same quote is read again with it.
  const answer = input.answerMessageId
    ? await inboxRepo.getForProcessing(scope, input.answerMessageId)
    : null;
  const resuming = answer !== null && existing?.status === 'draft';
  // A retried job continues a quote still being read or priced (a failure in between leaves it there);
  // one further along is not redone.
  if (existing && existing.status !== 'extracting' && existing.status !== 'pricing' && !resuming)
    return { kind: 'exists', quoteId: existing.id };
  const answerText = answer
    ? `\n\n--- The customer's answer (${localDateString(answer.receivedAt ?? answer.createdAt, deps.timeZone)}) ---\n${(answer.bodyText ?? '').slice(0, 4_000)}`
    : '';
  if (resuming) await quotesRepo.setQuoteStatus(scope, existing.id, { status: 'extracting', now });
  const tenant = await tenantsRepo.getTenant(scope);
  const customer = message.organizationId
    ? await organizationsRepo.getOrganization(scope, message.organizationId)
    : null;
  // A customer's quote currency confirmed as a rule (02 §4.1): code converts with the tenant's rates.
  // The quote row starts in the tenant's currency and takes its options' currency once they are priced,
  // so a quote priced later from partner replies (in the tenant's currency) never disagrees with it.
  const currency = await quoteCurrencyFor(
    scope,
    rules,
    customer?.kind === 'customer' ? customer.id : null,
    tenant.currency,
    now,
  );
  const quote =
    existing ??
    (await quotesRepo.createQuote(scope, {
      customerId: customer?.kind === 'customer' ? customer.id : null,
      contactId: message.contactId,
      requestMessageId: message.id,
      requestReceivedAt: message.receivedAt ?? message.createdAt,
      shipmentId: message.shipmentId,
      sourceChannel: message.channel === 'whatsapp' ? 'whatsapp' : 'email',
      currency: tenant.currency,
      now,
    }));
  deps.trace.task = await crewTask(
    scope,
    {
      roleKey: 'pricing_officer',
      kind: 'quote.draft',
      title: `${quote.number} · ${customer?.name ?? message.fromName ?? 'New request'}`,
      subjectType: 'quote',
      subjectId: quote.id,
      href: `/app/quotes/${quote.id}`,
    },
    deps.log,
  );
  await deps.trace.task.step(
    readingLabel(message.channel === 'whatsapp' ? 'whatsapp' : 'email', message.fromName),
    {
      stage: 'read',
      refs: [{ kind: 'record', type: 'message', id: message.id, label: message.subject ?? 'Request' }],
    },
  );
  const today = localDateString(now, deps.timeZone);
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'pricing_officer' as const,
    anchor: deps.anchor ?? null,
  };
  const extracted = await callAi(deps.ai, {
    ctx,
    promptKey: 'quote.extract_request',
    input: {
      channel: message.channel === 'whatsapp' ? 'whatsapp' : 'email',
      from: { address: message.fromAddress, name: message.fromName },
      subject: message.subject,
      bodyText: `${(message.bodyText ?? '').slice(0, 12_000)}${answerText}`,
      attachmentsText: deps.storage ? await attachmentText(scope, deps.storage, message.id) : null,
      messageDate: `${today} (${dayName(today)})`,
      customer: customer
        ? {
            name: customer.name,
            preferredLanguage:
              customer.preferredLanguage === 'ar' ? 'ar' : customer.preferredLanguage === 'en' ? 'en' : null,
          }
        : null,
    },
    subject: { type: 'quote', id: quote.id },
    memoryScope: { organizationId: customer?.id ?? null },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!extracted.ok) {
    // A passing outage is retried by the job; anything else goes to a person.
    if (extracted.error.retryable) throw new Error(`quote.extract_request: ${extracted.error.message}`);
    return handToPerson(deps, quote, message, 'The request could not be read automatically');
  }
  const e = withoutUngrounded(extracted.data);
  if (!e.isQuoteRequest) {
    await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'cancelled', now });
    return { kind: 'not_a_request', quoteId: quote.id };
  }
  const prepared = prepareRequest(factsOf(e), {
    today,
    workingDays: rules.general.workingDays,
    maxPieceCm: rules.pricing.oversize.maxPieceCm,
    manualDestinations: rules.pricing.manualDestinations,
    alwaysManual: customer?.flags?.alwaysManualQuotes === true,
    requestText: `${message.subject ?? ''}\n${message.bodyText ?? ''}${answerText}`,
    formatDate: dayText,
  });
  const requestText = `${message.subject ?? ''}\n${message.bodyText ?? ''}${answerText}`;
  const dg = prepared.special?.kind === 'dg' ? dgDetailsIn(requestText, e.unNumber.value) : null;
  await saveRequest(deps, quote.id, e, prepared, dg);
  const language = draftLanguage(
    rules,
    e.language === 'ar' || customer?.preferredLanguage === 'ar' ? 'ar' : 'en',
  );
  // Other routes in the same email get their quotes even when this one goes to a person or back to the
  // customer (02 §3.6 edge case 7): never dropped.
  const firstMode =
    prepared.request?.mode ?? (e.mode.value && e.mode.value !== 'unknown' ? e.mode.value : null);
  const firstRoute = firstMode
    ? {
        mode: firstMode,
        originCode: prepared.request?.originCode ?? resolveLocation(e.origin.value, firstMode) ?? '',
        destinationCode:
          prepared.request?.destinationCode ?? resolveLocation(e.destination.value, firstMode) ?? '',
        readyDate: prepared.request?.readyDate ?? null,
      }
    : null;
  // Without both places known, the first route cannot be told apart from the others: leave it to a person.
  const otherRoutes =
    firstRoute && firstRoute.originCode && firstRoute.destinationCode
      ? await quoteOtherRoutes(deps, { quote, message, customer, req: firstRoute, currency })
      : [];
  // Special cargo (DG, out of gauge, reefer, project) needs a fresh price from suppliers (B257) when the
  // Procurement Officer works; otherwise, and for every other hand-over reason, a person prices it.
  const procurementOn =
    Boolean(deps.send) && (await tenantsRepo.crewMode(scope, 'procurement_officer')) === 'normal';
  const toSuppliers = prepared.special !== null && procurementOn;
  if (prepared.handToPerson && !toSuppliers) return handToPerson(deps, quote, message, prepared.handToPerson);
  // What suppliers will need for special cargo (B257), asked once with what pricing needs; after the
  // customer's answer whatever is still missing goes to suppliers as "to be confirmed". An ordinary lane
  // without a rate is asked of suppliers as it is: a missing incoterm or date never holds up its prices.
  const needs = (going: boolean) =>
    going && !resuming && prepared.special !== null
      ? supplierNeeds({
          special: prepared.special,
          dg,
          readyDateGiven: e.readyDate.value !== null,
          incoterm: e.incoterm.value,
          mode: (prepared.request?.mode ?? firstMode ?? 'air') as Mode,
          grossKg: prepared.request?.grossKg ?? null,
          hasDimensions: (prepared.request?.pieces.length ?? 0) > 0,
        }).filter((n) => !prepared.missing.some((m) => m.field === n.field))
      : [];
  // Asked once: still missing after the customer's answer, a person takes it over (never a second
  // automatic question, which could go round in circles).
  const ask = (missing: Array<{ field: string; why: string }>) =>
    resuming
      ? handToPerson(
          deps,
          quote,
          message,
          `Still missing after the customer's answer: ${missing.map((m) => m.field).join(', ')}`,
        )
      : askCustomer(deps, {
          quote,
          message,
          missing,
          // The mode in words ("sea freight, FCL"), never its code: the AI echoes the summary to the customer.
          summary: [
            e.mode.value && e.mode.value !== 'unknown' ? REQUEST_MODE_WORDS[e.mode.value] : null,
            e.origin.value ? `from ${e.origin.value}` : null,
            e.destination.value ? `to ${e.destination.value}` : null,
          ]
            .filter(Boolean)
            .join(' '),
          language,
          customerName: customer?.name ?? message.fromName ?? 'the customer',
        });
  if (!prepared.request) return ask([...prepared.missing, ...needs(toSuppliers)]);
  if (toSuppliers) {
    const missing = needs(true);
    if (missing.length) return ask(missing);
    // The reason in the customer's own facts where code read them ("Dangerous goods (Class 3, UN1263)").
    const dgWords = dg
      ? [dg.dgClass.value ? `Class ${dg.dgClass.value}` : null, dg.unNumber.value].filter(Boolean)
      : [];
    const reason = dgWords.length ? `Dangerous goods (${dgWords.join(', ')})` : prepared.special!.label;
    return askSuppliers(deps, quote, reason, null);
  }

  const req = prepared.request;
  await deps.trace.task?.step(
    foundCargoLabel({
      pieces: v(e.pieces),
      packageType: v(e.packageType),
      dimensions: req.pieces.map((p) => ({ l: p.l, w: p.w, h: p.h, unit: p.unit ?? 'cm' })),
      containers: req.containers.map((c) => ({ count: c.count, type: c.type })),
      grossKg: req.grossKg,
      readyDay: dayText(req.readyDate).split(' ')[0] ?? null,
    }),
    { stage: 'extract', refs: requestRefs(e, message.id) },
  );
  const priced = await priceLane(deps, {
    req,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    currency,
    tenantCurrency: tenant.currency,
    today,
    serviceScope: e.serviceScope.value,
  });
  if (priced.kind === 'error') return handToPerson(deps, quote, message, priced.message);
  if (priced.kind === 'no_rate') {
    const { note, why } = priced;
    // Without a working Procurement Officer nobody asks partners: a person prices it (02 §3.6 step 7).
    if (!procurementOn) return handToPerson(deps, quote, message, note ?? 'No rate for this lane');
    const missing = needs(true);
    if (missing.length) return ask(missing);
    return askSuppliers(deps, quote, note ?? 'No rate for this lane', why);
  }
  const { options, chargeable, validUntil, checks, memory } = priced;
  return proposeQuote(deps, {
    quote,
    message,
    customer: customer ? { id: customer.id, name: customer.name } : null,
    language,
    tenantName: tenant.name,
    mode: req.mode,
    originCode: req.originCode,
    destinationCode: req.destinationCode,
    summary: requestSummary(req, e, chargeable.chargeableKg),
    options,
    validUntil,
    checks,
    chargeable,
    assumptions: [...prepared.assumptions, ...priced.doorNotes],
    evidence: {
      promptKey: 'quote.extract_request',
      ...(otherRoutes.length ? { otherRoutes } : {}),
      ...memoryEvidence(priced),
    },
    confidence: extracted.confidence ?? null,
    fallbackAiCallId: extracted.aiCallId,
    ...(memory.used ? { rateMemory: { observationId: memory.used.id } } : {}),
    memoryRepeat: memory.repeat,
  });
}

/** What the approval shows of rate memory: the banner of a price from memory, or the context lines. */
function memoryEvidence(priced: Extract<LanePricing, { kind: 'priced' }>): Record<string, unknown> {
  const { used, context, customerId } = priced.memory;
  if (used)
    return {
      rateMemory: {
        observationId: used.id,
        banner: memoryBanner(used),
        partner: used.organizationName ?? used.carrierName,
        price: observationPrice(used),
        emailedOn: used.observedOn,
        validTo: used.validTo,
        sourceMessageId: used.sourceMessageId,
        sourceFileId: used.sourceFileId,
      },
    };
  const lines = memoryContextLines(context, customerId);
  return lines.length ? { memoryContext: lines } : {};
}

export type LanePricing =
  | {
      kind: 'priced';
      options: QuoteOption[];
      chargeable: ReturnType<typeof chargeableFor>;
      validUntil: string;
      checks: QuoteCheck[];
      /** B231: what a door request's port-to-port price leaves out, in plain words for the reply. */
      doorNotes: string[];
      /** Rate memory on the lane (M14): the observation the price came from, and the ones shown as context. */
      memory: {
        used: rateMemoryRepo.ObservationListRow | null;
        context: rateMemoryRepo.ObservationListRow[];
        customerId: string | null;
        repeat: rateMemoryRepo.ObservationListRow | null;
      };
    }
  | { kind: 'no_rate'; note: string | null; why: string | null }
  | { kind: 'error'; message: string };

/**
 * Prices one lane (02 §3.6 steps 5–11), with no writes of its own: the sheet rates valid on the ready date,
 * else a bought price from rate memory (02 §3.6b), then chargeable quantity, local charges, margin rules,
 * rounding and checks, all in code. Shared by the pipeline and the shadow run's dry run.
 */
export async function priceLane(
  deps: Pick<PricingDeps, 'scope' | 'rules' | 'now' | 'timeZone'> & { trace?: { task: CrewTask | null } },
  input: {
    req: PricingRequest;
    customer: { id: string; name: string } | null;
    currency: string;
    tenantCurrency: string;
    today: string;
    /** Dry run (M14 shadow run): only what was seen before this moment counts as remembered. */
    asOf?: Date;
    /** Dry run: margins learned from the forwarder's own quotes, above the configured rules (B217). */
    extraMarginRules?: MarginRule[];
    /** The service the customer asked for ("door_to_door"…), as extracted (B231). */
    serviceScope?: string | null;
  },
): Promise<LanePricing> {
  const { scope, rules, now } = deps;
  const { req, customer, currency, today } = input;
  const trace = deps.trace?.task ?? null;
  const groups = (code: string) => [code, ...(LOCATION_GROUPS[code] ?? [])];
  const rows = await pricingRepo.ratesForLane(scope, {
    mode: req.mode,
    origins: groups(req.originCode),
    destinations: groups(req.destinationCode),
  });
  const query = {
    mode: req.mode,
    originCode: req.originCode,
    destinationCode: req.destinationCode,
    readyDate: req.readyDate,
  };
  // Several container sizes: each size is priced at its own rate (B150); a size without one is never
  // priced at another size's rate.
  const fcl =
    req.mode === 'sea_fcl' && new Set(req.containers.map((c) => c.unit)).size > 1
      ? containerLegs(rows, query, req.containers, LOCATION_GROUPS)
      : null;
  let lane = fcl
    ? { valid: fcl.missing.length > 0 ? [] : fcl.legs.flatMap((l) => l.rates), expired: fcl.expired }
    : laneRates(
        rows,
        { ...query, ...(req.containers[0] ? { unit: req.containers[0].unit } : {}) },
        LOCATION_GROUPS,
      );
  // Rate memory, the second source (02 §3.6b): bought prices seen in past emails, fresh and confident.
  const memoryRule = rules.pricing.rateMemory;
  const tenant = await tenantsRepo.getTenant(scope);
  const accepted = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds).accepted;
  const remembered = memoryRule.enabled
    ? laneObservations(
        (
          await rateMemoryRepo.observationsForLane(scope, {
            mode: req.mode,
            origins: groups(req.originCode),
            destinations: groups(req.destinationCode),
            since: new Date(now.getTime() - (memoryRule.maxAgeDays + 1) * 86_400_000),
            ...(input.asOf ? { before: input.asOf } : {}),
            timeZone: deps.timeZone,
          })
        ).filter((o) => !input.asOf || o.observedAt < input.asOf),
        {
          ...query,
          today,
          maxAgeDays: memoryRule.maxAgeDays,
          accepted,
        },
        LOCATION_GROUPS,
      )
    : [];
  // Context and the 7-day repeat read every unit (a sent quote is often a total); the price itself only
  // a bought rate for the container priced. A mixed-size FCL request is never priced from memory: one
  // remembered size is not the others' price.
  const fclUnit = req.mode === 'sea_fcl' && req.containers[0] ? req.containers[0].unit : undefined;
  const used =
    lane.valid.length === 0 && !fcl
      ? pricingObservation(remembered.filter((o) => fclUnit === undefined || o.unit === fclUnit))
      : null;
  if (used) lane = { valid: [observationRate(used, memoryRule.maxAgeDays)], expired: lane.expired };
  // Edge case 9 from memory: this customer's own quote for the lane in the last 7 days.
  const repeat = customer
    ? (remembered.find(
        (o) =>
          o.kind === 'sold' &&
          o.organizationId === customer.id &&
          o.observedOn >= addDays(today, -7) &&
          o.validTo !== null &&
          o.validTo >= today &&
          quoteNumberIn(o.sourceSubject) !== null,
      ) ?? null)
    : null;
  if (lane.valid.length === 0) {
    // Say why the lane's rates were not used, against the ready date: "expire Saturday" alone read as if
    // a rate existed and should have been used.
    const ended = lane.expired.filter((r) => r.validTo < req.readyDate);
    const ends = ended
      .map((r) => r.validTo)
      .sort()
      .at(-1);
    const starts = lane.expired
      .filter((r) => r.validFrom > req.readyDate)
      .map((r) => r.validFrom)
      .sort()
      .at(0);
    const why = ends
      ? `this lane's ${ended.length === 1 ? 'rate expires' : 'rates expire'} ${dayText(ends)}, before the cargo is ready on ${dayText(req.readyDate)}`
      : starts
        ? `this lane's rates start ${dayText(starts)}, after the cargo is ready on ${dayText(req.readyDate)}`
        : null;
    // A remembered bought rate that cannot price several container sizes says so: "no bought rate yet"
    // would be untrue (a shadow run showed exactly that to the forwarder).
    const sizes = [...new Set(req.mode === 'sea_fcl' ? req.containers.map((c) => c.type) : [])];
    const mixedFromMemory = sizes.length > 1 && remembered.some((o) => o.kind === 'bought');
    // A mixed-size FCL request with a size the lane has no rate for says which size (B150).
    const note = mixedFromMemory
      ? `Several container sizes (${sizes.join(', ')}): a remembered rate prices one size only`
      : fcl && fcl.legs.length > 0
        ? `No rate for ${fcl.missing.join(' or ')} on this lane`
        : why
          ? `No rate for the ready date: ${why}`
          : null;
    return { kind: 'no_rate', note, why };
  }

  const chargeable = chargeableFor(req, rules);
  const [charges, marginRules, stats] = await Promise.all([
    pricingRepo.localChargesAt(scope, { mode: req.mode, locations: [req.originCode, req.destinationCode] }),
    pricingRepo.marginRulesOf(scope),
    customer ? quotesRepo.customerQuoteStats(scope, customer.id, { now, timeZone: deps.timeZone }) : null,
  ]);
  const extra = input.extraMarginRules ?? [];
  const floor = floorFor(
    [...extra, ...marginRules],
    {
      mode: req.mode,
      customerId: customer?.id ?? null,
      originCode: req.originCode,
      destinationCode: req.destinationCode,
    },
    rules.pricing.minimumMarginPercent,
  );
  let options: QuoteOption[];
  try {
    options = buildOptions({
      mode: req.mode,
      direction: req.direction,
      originCode: req.originCode,
      destinationCode: req.destinationCode,
      incoterm: req.incoterm,
      customerId: customer?.id ?? null,
      chargeableQty: chargeable.qty,
      chargeableKg: chargeable.chargeKg,
      containers: chargeable.containers,
      containerSizes: chargeable.containerSizes,
      volumeCbm: chargeable.volumeCbm,
      currency,
      fx: rules.invoices.fx,
      localCharges: charges,
      rates: lane.valid,
      ...(fcl ? { legs: fcl.legs } : {}),
      floorPercent: floor,
      // Fixed markups and minimum margins are tenant-currency amounts: moved to the quote's currency.
      marginRules: [
        ...extra,
        ...marginRulesIn(marginRules, input.tenantCurrency, currency, rules.invoices.fx),
      ],
      defaultMarkupPercent: rules.pricing.defaultMarkupPercent,
      roundSellTo: rules.pricing.roundSellTo,
      maxOptions: rules.pricing.maxOptions,
      order: rules.pricing.defaultOptionOrder,
      usualPick: stats?.usuallyPicks ?? 'no_history',
    });
  } catch (error) {
    if (error instanceof PricingError) return { kind: 'error', message: error.message };
    throw error;
  }
  // Each option says where its price came from: a remembered price is never mistaken for a sheet's.
  if (used) options = options.map((o) => ({ ...o, source: 'rate_memory' as const, observationId: used.id }));
  await trace?.step(chargeableLabel(chargeable.chargeableKg, chargeable.formula), {
    stage: 'compute',
    refs: [
      {
        kind: 'value',
        key: 'chargeable_kg',
        value:
          chargeable.chargeableKg === null
            ? chargeable.formula
            : `${formatNumber(chargeable.chargeableKg)} kg`,
        formula: chargeable.formula,
      },
    ],
  });
  const usedRates = lane.valid.filter((r) => options.some((o) => o.rateRefs.includes(r.id)));
  await trace?.step(
    ratesLabel({
      sheet: usedRates[0]?.sheetName ?? null,
      from: req.originCode.slice(2),
      to: req.destinationCode.slice(2),
      options: options.length,
    }),
    {
      stage: 'rule',
      refs: usedRates.map((r) => ({
        kind: 'rate' as const,
        rateId: r.id,
        sheetId: null,
        label: [r.sheetName, r.carrierName, `${r.originCode.slice(2)} → ${r.destinationCode.slice(2)}`]
          .filter(Boolean)
          .join(' · '),
      })),
    },
  );
  const validUntil = quoteValidUntil(today, rules.pricing.quoteValidityDays, options);
  const checks = quoteChecks({
    readyDate: req.readyDate,
    validUntil,
    options,
    isHazardous: false,
    specialHandling: false,
    chargeableFormula: chargeable.formula,
    floorPercent: floor,
    customerName: customer?.name ?? null,
    // FCL: a weight over the containers' payload is flagged (edge case 13).
    payloadWarning:
      req.mode === 'sea_fcl' && req.grossKg !== null
        ? payloadWarning(
            req.grossKg,
            req.containers.map((c) => ({ type: PAYLOAD_TYPE[c.unit] ?? c.type, count: c.count })),
          )
        : null,
  });
  await trace?.step(checksLabel(checks), {
    stage: 'check',
    refs: [{ kind: 'rule', rule: 'margin', id: null, label: `Minimum margin ${formatNumber(floor)}%` }],
  });
  const doorNotes = doorScopeNotes({
    serviceScope: input.serviceScope ?? null,
    mode: req.mode,
    direction: req.direction,
    incoterm: req.incoterm,
    originCode: req.originCode,
    destinationCode: req.destinationCode,
    localCharges: charges,
    fromMemory: Boolean(used),
  });
  return {
    kind: 'priced',
    options,
    chargeable,
    validUntil,
    checks,
    doorNotes,
    memory: { used, context: remembered, customerId: customer?.id ?? null, repeat },
  };
}

export interface QuoteProposal {
  quote: QuoteRef;
  message: Message;
  customer: { id: string; name: string } | null;
  language: 'en' | 'ar';
  tenantName: string;
  mode: PricingRequest['mode'];
  originCode: string;
  destinationCode: string;
  summary: string;
  options: QuoteOption[];
  validUntil: string;
  checks: QuoteCheck[];
  chargeable: { formula: string; chargeableKg: number | null };
  assumptions: string[];
  evidence: Record<string, unknown>;
  confidence: number | null;
  fallbackAiCallId: string | null;
  /** M14: priced from rate memory; the approval needs "I confirm this rate". */
  rateMemory?: { observationId: string };
  /** M14 edge case 9: this customer's own quote for the lane in the last 7 days, found in rate memory. */
  memoryRepeat?: rateMemoryRepo.ObservationListRow | null;
}

/**
 * Stores the priced options and checks, has the AI word the reply (numbers checked against the input,
 * §4.6), and proposes the `send_quote` approval (02 §3.6 steps 11–13). Shared by the rate-sheet path and
 * the partner-rates path (02 §3.7 step 7).
 */
export async function proposeQuote(deps: PricingDeps, p: QuoteProposal): Promise<PricingOutcome> {
  const { scope, rules, now } = deps;
  const { quote, message, customer, language, validUntil, checks, chargeable } = p;
  // A customer's option order confirmed as a rule is applied by code (02 §4.1); the letters stay.
  const options = await orderedForCustomer(scope, p.options, customer?.id ?? null, now);
  await quotesRepo.replaceQuoteChecks(scope, quote.id, checks);
  await quotesRepo.saveQuotePricing(scope, quote.id, {
    options: options.map((o) => ({ ...o })),
    chargeableWeightKg: chargeable.chargeableKg,
    validUntil,
    status: 'draft',
    ...(options[0] ? { currency: options[0].currency } : {}),
    now,
  });

  const recommended = options.find((o) => o.recommended) ?? options[0]!;
  const drafted = await draftQuoteReply(deps, { ...p, options });
  const { channel, contactName, subject, simplified, aiCallId } = drafted;
  // The same lane quoted to this customer in the last 7 days and still valid (02 §3.6 edge case 9): the
  // reply names it, in code's words, and the approver sees it.
  const earlier = customer
    ? await quotesRepo.earlierSameLane(scope, {
        customerId: customer.id,
        mode: p.mode,
        originCode: p.originCode,
        destinationCode: p.destinationCode,
        since: new Date(now.getTime() - 7 * 86_400_000),
        today: localDateString(now, deps.timeZone),
        excludeId: quote.id,
      })
    : null;
  const earlierBest = earlier
    ? ((earlier.options.find((o) => o.recommended === true) ?? earlier.options[0]) as
        { totalMinor?: unknown; currency?: unknown } | undefined)
    : undefined;
  const samePrice =
    earlierBest?.totalMinor === recommended.totalMinor && earlierBest?.currency === recommended.currency;
  // Not in `quotes` but in rate memory (a quote sent before Marsa): named the same way, from the email.
  const remembered = !earlier ? (p.memoryRepeat ?? null) : null;
  const rememberedSame =
    remembered !== null &&
    remembered.unit === 'per_shipment' &&
    remembered.priceMinor === recommended.totalMinor &&
    remembered.currency === recommended.currency;
  const repeated =
    earlier && earlier.sentAt && earlier.validUntil
      ? afterGreeting(
          drafted.body,
          repeatLine({
            number: earlier.number,
            sentOn: dayText(localDateString(earlier.sentAt, deps.timeZone)).replace(/^\w+ /, ''),
            validUntil: dayText(earlier.validUntil).replace(/^\w+ /, ''),
            samePrice,
            language,
          }),
        )
      : remembered && remembered.validTo
        ? afterGreeting(
            drafted.body,
            repeatLine({
              number: quoteNumberIn(remembered.sourceSubject)!,
              sentOn: shortDay(remembered.observedOn),
              validUntil: shortDay(remembered.validTo),
              samePrice: rememberedSame,
              language,
            }),
          )
        : drafted.body;
  // The other routes of the same email, in code's words: this reply never reads as the whole answer.
  const others = otherRoutesLine(
    Array.isArray(p.evidence.otherRoutes) ? (p.evidence.otherRoutes as string[]) : [],
    language,
  );
  const body = others ? afterGreeting(repeated, others) : repeated;
  const belowFloor = checks.some((c) => c.kind === 'margin_floor' && c.result !== 'pass');
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: `Quote ready: ${MODE_TEXT[p.mode].replace(' freight', '').replace(' (FCL)', ' FCL').replace(' (LCL)', ' LCL')} ${p.originCode.slice(2)} → ${p.destinationCode.slice(2)}`,
      summary: `${customer?.name ?? message.fromName ?? 'Customer'} · ${options.length === 1 ? formatMoney(recommended.totalMinor, recommended.currency) : `best ${formatMoney(Math.min(...options.map((o) => o.totalMinor)), recommended.currency)}`}`,
      payload: {
        quoteId: quote.id,
        recommendedOptionId: recommended.id,
        belowMarginFloor: belowFloor,
        ...(p.rateMemory ? { rateMemory: p.rateMemory } : {}),
        message:
          channel === 'whatsapp'
            ? {
                channel: 'whatsapp',
                to: message.fromAddress ?? '',
                contactId: message.contactId,
                body,
                language,
              }
            : {
                channel: 'email',
                fromMailboxId: message.mailboxId,
                to: [{ email: message.fromAddress ?? '', name: contactName, contactId: message.contactId }],
                // The quote's number in the subject, by code: the customer's reply is matched by it.
                subject: withQuoteNumber(
                  subject ?? `Re: ${message.subject ?? 'Your quote request'}`,
                  quote.number,
                ),
                body,
                language,
                inReplyToMessageId: message.id,
              },
      },
      evidence: {
        ...p.evidence,
        requestSummary: p.summary,
        quoteNumber: quote.number,
        chargeable: chargeable.formula,
        assumptions: p.assumptions,
        draftSimplified: simplified,
        ...(earlier ? { repeatOf: { number: earlier.number, quoteId: earlier.id, samePrice } } : {}),
        ...(remembered
          ? {
              repeatOf: {
                number: quoteNumberIn(remembered.sourceSubject),
                quoteId: null,
                observationId: remembered.id,
                samePrice: rememberedSame,
              },
            }
          : {}),
      },
      subjectType: 'quote',
      subjectId: quote.id,
      shipmentId: message.shipmentId,
      organizationId: customer?.id ?? null,
      // Approval limits are in the tenant's base currency (a USD quote is checked at its AED value).
      ...amountForLimits(recommended.totalMinor, recommended.currency, rules.invoices.fx),
      confidence: p.confidence,
      idempotencyKey: `send_quote:${quote.id}`,
      aiCallId: aiCallId ?? p.fallbackAiCallId,
      auditSummary: `Pricing Officer drafted ${quote.number} (${MODE_TEXT[p.mode]} ${p.originCode.slice(2)} → ${p.destinationCode.slice(2)})`,
    },
  );
  // Priced: no longer waiting on suppliers or a person (the reason they were asked stays in the trace).
  await quotesRepo.setQuoteStatus(scope, quote.id, {
    status: 'pending_approval',
    handedToPersonReason: null,
    now,
  });
  await deps.trace?.task?.waiting(result.id, quoteReadyLabel(recommended.totalMinor, recommended.currency), {
    title: `${quote.number} · ${customer?.name ?? message.fromName ?? 'Customer'} · ${MODE_SHORT[p.mode]} ${p.originCode.slice(2)} → ${p.destinationCode.slice(2)}`,
  });
  await quotesRepo.recordQuoteDrafted(scope, {
    shipmentId: message.shipmentId,
    approvalId: result.id,
    title: `Quote ${quote.number} drafted`,
    now,
  });
  await writeAudit(scope, {
    action: 'quote.drafted',
    summary: `Pricing Officer drafted ${quote.number}`,
    subjectType: 'quote',
    subjectId: quote.id,
    details: { approvalId: result.id, options: options.length, simplified },
    feed: true,
  });
  return { kind: 'drafted', quoteId: quote.id, approvalId: result.id };
}

/**
 * The reply, worded by the AI from what code priced, numbers checked against the input (§4.6); without a
 * draft that passes the guard, the code's own plain wording. Shared with the re-draft after a new rule.
 */
export async function draftQuoteReply(
  deps: PricingDeps,
  p: Pick<
    QuoteProposal,
    | 'quote'
    | 'message'
    | 'customer'
    | 'language'
    | 'tenantName'
    | 'summary'
    | 'options'
    | 'validUntil'
    | 'assumptions'
  >,
) {
  const { scope, rules } = deps;
  const { quote, message, customer, language, options, validUntil } = p;
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'pricing_officer' as const,
    anchor: deps.anchor ?? null,
  };
  const summary = p.summary;
  const contactName = message.fromName;
  const signature = await signatureOf(scope, rules, p.tenantName);
  const channel = message.channel === 'whatsapp' ? 'whatsapp' : 'email';
  const replyInput: PromptInput<'quote.draft_reply'> = {
    language,
    channel,
    customer: { name: customer?.name ?? message.fromName ?? 'Customer', contactName },
    request: summary,
    options: options.map((o) => ({
      label: o.label,
      routing: o.routing,
      transitDays: o.transitDays === null ? null : o.transitDays === 1 ? '1 day' : `${o.transitDays} days`,
      sellTotal: formatMoney(o.totalMinor, o.currency),
      keyInclusions: o.lines.map((l) => l.label),
      keyExclusions: ['Duties and taxes'],
    })),
    validUntil: dayText(validUntil),
    assumptions: ['Rates subject to space and final dimensions', ...p.assumptions],
    missingInfo: [],
    // Settings › Pricing "All-in next to every price".
    styleRules: rules.pricing.allInWording ? ['Write "all-in" next to every price'] : [],
    tone: 'formal',
    originalSubject: message.subject,
    originalMessageExcerpt: (message.bodyText ?? '').slice(0, 1_500),
    signature,
  };
  const drafted = await callAi(deps.ai, {
    ctx,
    promptKey: 'quote.draft_reply',
    input: replyInput,
    subject: { type: 'quote', id: quote.id },
    memoryScope: { organizationId: customer?.id ?? null },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  // Without a draft that passes the number guard, the code's own plain wording goes to the person.
  const simplified = !drafted.ok;
  const subject = drafted.ok
    ? drafted.data.subject
    : channel === 'email'
      ? `Re: ${message.subject ?? 'Your quote request'}`
      : null;
  const body = drafted.ok ? drafted.data.body : plainReply(replyInput);
  return { channel, contactName, subject, body, simplified, aiCallId: drafted.ok ? drafted.aiCallId : null };
}

/** The currency a customer's confirmed rule names, when the tenant has an exchange rate for it. */
async function quoteCurrencyFor(
  scope: TenantDb,
  rules: Rules,
  organizationId: string | null,
  fallback: string,
  now: Date,
): Promise<string> {
  const codeRules = await memoryRepo.codeRulesFor(scope, { crewRoleKey: 'pricing_officer', organizationId });
  const rule = codeRules.find((r) => quotePreferences([r.action]).quoteCurrency);
  const wanted = rule ? quotePreferences([rule.action]).quoteCurrency : undefined;
  const fx = rules.invoices.fx;
  if (!rule || !wanted || (wanted !== fx.base && fx.rates[wanted] === undefined) || wanted === fallback)
    return fallback;
  await memoryRepo.markMemoryUsed(scope, [rule.id], now);
  return wanted;
}

/** An approval's amount as its limits read it: in the tenant's base currency when there is a rate. */
function amountForLimits(minor: number, currency: string, fx: Rules['invoices']['fx']) {
  const inBase = convertMinor(minor, currency, fx.base, fx);
  return inBase === null ? { amountMinor: minor, currency } : { amountMinor: inBase, currency: fx.base };
}

/** The options in the order a customer's confirmed rule asks for (cheapest or fastest first), else as priced. */
export async function orderedForCustomer<T extends QuoteOption>(
  scope: TenantDb,
  options: T[],
  organizationId: string | null,
  now: Date,
): Promise<T[]> {
  const rules = await memoryRepo.codeRulesFor(scope, { crewRoleKey: 'pricing_officer', organizationId });
  const ordering = rules.find((r) => quotePreferences([r.action]).optionOrder);
  const order = ordering ? quotePreferences([ordering.action]).optionOrder : undefined;
  if (!ordering || !order) return options;
  await memoryRepo.markMemoryUsed(scope, [ordering.id], now);
  return presentOptions(options, order);
}

const DAYS = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;
const dayName = (date: string) => DAYS[weekdayOf(date)];

type QuoteRef = { id: string; number: string };
type Message = NonNullable<Awaited<ReturnType<typeof inboxRepo.getForProcessing>>>;

async function saveRequest(
  deps: PricingDeps,
  quoteId: string,
  e: Extraction,
  prepared: PreparedRequest,
  dg: DgDetails | null = null,
) {
  const req = prepared.request;
  // The chargeable quantities go with the request, so a quote priced later from partner replies uses
  // them (per-kg prices on chargeable kg, per-cbm on the volume from the pieces, 02 §3.7 step 6).
  const chargeable = req ? chargeableFor(req, deps.rules) : null;
  await quotesRepo.saveQuoteRequest(deps.scope, quoteId, {
    mode: req?.mode ?? (e.mode.value && e.mode.value !== 'unknown' ? e.mode.value : null),
    direction: req?.direction ?? null,
    originCode: req?.originCode ?? null,
    originName: e.origin.value,
    destinationCode: req?.destinationCode ?? null,
    destinationName: e.destination.value,
    cargo: {
      pieces: req?.pieceCount ?? e.pieces.value,
      packageType: e.packageType.value,
      dimensions: req?.pieces ?? [],
      grossWeightKg: req?.grossKg ?? null,
      volumeCbm: chargeable && chargeable.volumeCbm > 0 ? chargeable.volumeCbm : e.volumeCbm.value,
      containers: req?.containers ?? [],
      commodity: e.commodity.value,
      isHazardous: e.isHazardous.value === 'yes',
      unNumber: e.unNumber.value,
      // Code's reading of the customer's words (B257): what the suppliers are told.
      dg: dg
        ? { unNumber: dg.unNumber.value, dgClass: dg.dgClass.value, packingGroup: dg.packingGroup.value }
        : null,
      special: prepared.special,
      temperatureControlled: e.temperatureControlled.value === 'yes',
      readyDate: req?.readyDate ?? null,
      readyDateStated: e.readyDate.value !== null,
      incoterm: req?.incoterm ?? null,
      serviceScope: e.serviceScope.value,
      assumptions: prepared.assumptions,
    },
    // The highlighted words in the approval come from these quotes (02 §2.5.2).
    extractedEvidence: Object.fromEntries(
      (
        [
          'mode',
          'origin',
          'destination',
          'pieces',
          'grossWeight',
          'grossWeightUnit',
          'commodity',
          'readyDate',
        ] as const
      )
        .filter((k) => e[k].value !== null)
        .map((k) => [k, { value: e[k].value, quote: e[k].source.quote, confidence: e[k].confidence }]),
    ),
    chargeableWeightKg: chargeable?.chargeableKg ?? null,
    status: 'pricing',
    now: deps.now,
  });
}

/**
 * The approval's sign-off: the sales lead named in the settings, else the company (memory rules may say
 * whom). With `signatureByUser` the person who approves signs instead (the engine swaps the name); without
 * it, drafts are signed by the company alone.
 */
export async function signatureOf(scope: TenantDb, rules: Rules, company: string): Promise<string> {
  if (!rules.general.signatureByUser) return company;
  const id = rules.escalation.salesUserId ?? rules.escalation.operationsUserId;
  const user = id ? (await usersRepo.listUsers(scope)).find((u) => u.id === id) : null;
  return user ? `${user.name}\n${company}` : company;
}

/**
 * Several routes in one request (02 §3.6 edge case 7): the first is priced here; each other route becomes
 * its own quote for the same email, waiting for a person, so none is silently dropped. Made once: a
 * retried job finds them. Returns the other routes' quotes ("DXB → RUH (Q-1196)") for the approver.
 */
async function quoteOtherRoutes(
  deps: PricingDeps,
  input: {
    quote: QuoteRef;
    message: Message;
    customer: { id: string; kind: string } | null;
    /** The first route as read; the other routes are found in the request's words. */
    req: Pick<PricingRequest, 'mode' | 'originCode' | 'destinationCode'> & { readyDate: string | null };
    currency: string;
  },
): Promise<string[]> {
  const { scope, now } = deps;
  const { message, req } = input;
  const text = `${message.subject ?? ''}\n${message.bodyText ?? ''}`;
  const others = routesIn(text, req.mode).filter(
    (r) => !(r.origin === req.originCode && r.destination === req.destinationCode),
  );
  if (others.length === 0) return [];
  const made = await quotesRepo.quotesForMessage(scope, message.id);
  const label = (r: { origin: string; destination: string }) =>
    `${r.origin.slice(2)} → ${r.destination.slice(2)}`;
  if (made.length > 1)
    return made.slice(1).map((q, i) => `${others[i] ? label(others[i]) : 'another route'} (${q.number})`);
  const out: string[] = [];
  for (const [i, route] of others.entries()) {
    const sibling = await quotesRepo.createQuote(scope, {
      customerId: input.customer?.kind === 'customer' ? input.customer.id : null,
      contactId: message.contactId,
      requestMessageId: message.id,
      requestReceivedAt: message.receivedAt ?? message.createdAt,
      shipmentId: null,
      sourceChannel: message.channel === 'whatsapp' ? 'whatsapp' : 'email',
      currency: input.currency,
      // After the first route's quote, so the email's own quote stays the first one found for it.
      now: new Date(now.getTime() + i + 1),
    });
    await quotesRepo.saveQuoteRequest(scope, sibling.id, {
      mode: req.mode,
      direction: laneDirection(route.origin, route.destination),
      originCode: route.origin,
      originName: route.origin.slice(2),
      destinationCode: route.destination,
      destinationName: route.destination.slice(2),
      cargo: { readyDate: req.readyDate },
      extractedEvidence: {},
      status: 'draft',
      now,
    });
    await handToPerson(deps, sibling, message, `Another route in the same request: ${label(route)}`);
    out.push(`${label(route)} (${sibling.number})`);
  }
  return out;
}

/**
 * Suppliers are asked for a fresh price (02 §3.6 step 7, B257): the quote waits in "needs rates" and the
 * Procurement Officer drafts the requests. `reason` is what the quote shows ("Hazardous cargo (UN1263)").
 */
async function askSuppliers(
  deps: PricingDeps,
  quote: { id: string; number: string },
  reason: string,
  why: string | null,
): Promise<PricingOutcome> {
  const { scope, now } = deps;
  await quotesRepo.setQuoteStatus(scope, quote.id, {
    status: 'needs_rates',
    handedToPersonReason: reason,
    now,
  });
  await deps.send!('rates.request', { quoteId: quote.id, why: reason });
  await writeAudit(scope, {
    action: 'quote.needs_rates',
    summary: why
      ? `Pricing Officer found no rate it could use for ${quote.number}: ${why}`
      : `Pricing Officer asked suppliers for ${quote.number}: ${reason}`,
    subjectType: 'quote',
    subjectId: quote.id,
    feed: true,
  });
  return { kind: 'needs_rates', quoteId: quote.id, note: reason };
}

async function handToPerson(
  deps: PricingDeps,
  quote: QuoteRef,
  message: Message,
  reason: string,
): Promise<PricingOutcome> {
  await quotesRepo.setQuoteStatus(deps.scope, quote.id, {
    status: 'draft',
    handedToPersonReason: reason,
    now: deps.now,
  });
  await writeAudit(deps.scope, {
    action: 'quote.handed_to_person',
    summary: `Pricing Officer handed ${quote.number} to a person: ${reason}`,
    subjectType: 'quote',
    subjectId: quote.id,
    details: { reason, messageId: message.id },
    feed: true,
  });
  const team = (await usersRepo.listUsers(deps.scope)).filter(
    (u) => u.isActive && u.role !== 'operator' && (u.department === 'sales' || u.role === 'owner'),
  );
  if (team.length) {
    await deps.notifier
      .notify({
        tenantId: deps.scope.tenantId,
        recipients: team.map((u) => ({ userId: u.id })),
        channels: ['in_app'],
        kind: 'system',
        title: `${quote.number} needs a person: ${reason}`,
        body: message.subject ?? null,
        link: '/app/quotes',
        traceId: deps.scope.ctx.traceId,
      })
      .catch((error: unknown) => deps.log?.warn({ event: 'quote.handover_notify_failed', err: error }));
  }
  return { kind: 'handed_to_person', quoteId: quote.id, reason };
}

async function askCustomer(
  deps: PricingDeps,
  input: {
    quote: QuoteRef;
    message: Message;
    missing: Array<{ field: string; why: string }>;
    summary: string;
    language: 'en' | 'ar';
    customerName: string;
    /** A person's question on a quote already waiting for approval: the quote keeps its status. */
    byPerson?: { key: string };
  },
): Promise<PricingOutcome> {
  const { scope, rules, now } = deps;
  const { quote, message, language, missing, summary } = input;
  const tenant = await tenantsRepo.getTenant(scope);
  const signature = await signatureOf(scope, rules, tenant.name);
  const channel = message.channel === 'whatsapp' ? 'whatsapp' : 'email';
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'pricing_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'quote.draft_question',
    input: {
      language,
      customer: { name: input.customerName, contactName: message.fromName },
      missingInfo: missing,
      requestSummary: summary || (message.subject ?? 'Your quote request'),
      originalSubject: message.subject,
      originalMessageExcerpt: (message.bodyText ?? '').slice(0, 1_500),
      signature,
      channel,
    },
    subject: { type: 'quote', id: quote.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  const body = drafted.ok
    ? drafted.data.body
    : language === 'ar'
      ? [
          `السادة ${message.fromName ?? input.customerName}،`,
          '',
          'شكراً لطلبكم. لتسعير الشحنة، نرجو تزويدنا بما يلي:',
          ...missing.map((m) => `- ${MISSING_AR[m.field] ?? m.field}`),
          '',
          'سنرسل لكم السعر فور استلام هذه التفاصيل.',
          '',
          signature,
        ].join('\n')
      : [
          `Dear ${message.fromName ?? input.customerName},`,
          '',
          'Thank you for your request. To price it, could you tell us:',
          ...missing.map((m) => `- the ${m.field}`),
          '',
          'We will send the price as soon as we receive these details.',
          '',
          signature,
        ].join('\n');
  if (!input.byPerson) await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'draft', now });
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'pricing_officer',
      kind: channel === 'whatsapp' ? 'send_whatsapp' : 'send_email',
      title: input.byPerson
        ? `Ask ${input.customerName} about ${quote.number}`
        : `Ask ${input.customerName} for the missing details`,
      summary: missing.map((m) => m.field).join(', '),
      payload: {
        message:
          channel === 'whatsapp'
            ? {
                channel: 'whatsapp',
                to: message.fromAddress ?? '',
                contactId: message.contactId,
                body,
                language,
              }
            : {
                channel: 'email',
                fromMailboxId: message.mailboxId,
                to: [
                  { email: message.fromAddress ?? '', name: message.fromName, contactId: message.contactId },
                ],
                subject:
                  (drafted.ok ? drafted.data.subject : null) ??
                  `Re: ${message.subject ?? 'Your quote request'}`,
                body,
                language,
                inReplyToMessageId: message.id,
              },
      },
      evidence: { quoteNumber: quote.number, missing: missing.map((m) => m.field) },
      subjectType: 'quote',
      subjectId: quote.id,
      shipmentId: message.shipmentId,
      organizationId: message.organizationId,
      idempotencyKey: input.byPerson
        ? `ask_customer:${quote.id}:${input.byPerson.key}`
        : `ask_customer:${quote.id}`,
      aiCallId: drafted.ok ? drafted.aiCallId : null,
      auditSummary: input.byPerson
        ? `Pricing Officer drafted a question to the customer about ${quote.number}`
        : `Pricing Officer asked for the missing details of ${quote.number}`,
    },
  );
  return { kind: 'asked_customer', quoteId: quote.id, approvalId: result.id };
}

/** The code's own reply when the AI's draft is not usable (02 §3.6 edge case 15): the same facts, plainly. */
function plainReply(input: {
  language: 'en' | 'ar';
  customer: { name: string; contactName: string | null };
  request: string;
  options: Array<{ label: string; sellTotal: string }>;
  validUntil: string;
  assumptions: string[];
  styleRules: string[];
  signature: string;
}): string {
  const allIn = input.styleRules.some((r) => r.includes('all-in'));
  const notes = input.assumptions.length ? ` ${input.assumptions.join('. ')}.` : '';
  const prices = input.options.map((o) => `${o.label}: ${o.sellTotal}${allIn ? ' all-in' : ''}`);
  if (input.language === 'ar') {
    return [
      `السادة ${input.customer.contactName ?? input.customer.name}،`,
      '',
      `شكراً لطلبكم: ${input.request}.`,
      '',
      ...prices,
      '',
      `الأسعار صالحة حتى ${input.validUntil}.${notes}`,
      '',
      'يرجى تأكيد الخيار الذي تفضلونه.',
      '',
      input.signature,
    ].join('\n');
  }
  return [
    `Dear ${input.customer.contactName ?? input.customer.name},`,
    '',
    `Thank you for your request: ${input.request}.`,
    '',
    ...prices,
    '',
    `Valid until ${input.validUntil}.${notes}`,
    '',
    'Please confirm the option you prefer.',
    '',
    input.signature,
  ].join('\n');
}

/**
 * "Ask customer" on a quote waiting for approval (02 §2.5.2): the person's question becomes a separate
 * draft to the customer, written by the AI like the missing-details question and approved like any send.
 * The quote keeps waiting for its own approval.
 */
export async function askCustomerAboutQuote(
  deps: PricingDeps,
  input: { quoteId: string; question: string },
): Promise<{ approvalId: string } | null> {
  const { scope } = deps;
  const detail = await quotesRepo.getQuoteDetail(scope, input.quoteId);
  const messageId = detail?.requestMessageId ?? null;
  const message = messageId ? await inboxRepo.getForProcessing(scope, messageId) : null;
  if (!detail || !message) return null;
  const question = input.question.trim().slice(0, 300);
  if (!question) return null;
  const arabic = /\p{Script=Arabic}/u.test(`${message.subject ?? ''} ${message.bodyText ?? ''}`);
  const outcome = await askCustomer(deps, {
    quote: { id: detail.id, number: detail.number },
    message,
    missing: [{ field: question, why: 'asked by the person approving the quote' }],
    summary: [detail.originName, detail.destinationName].filter(Boolean).join(' → '),
    language: arabic ? 'ar' : 'en',
    customerName: detail.customerName ?? message.fromName ?? 'the customer',
    byPerson: { key: createHash('sha256').update(question.toLowerCase()).digest('hex').slice(0, 16) },
  });
  return outcome.kind === 'asked_customer' ? { approvalId: outcome.approvalId } : null;
}

/** "Re: Air freight DXB to Frankfurt · Q-1195", unless the subject names the quote already. */
export function withQuoteNumber(subject: string, number: string): string {
  return subject.includes(number) ? subject : `${subject} · ${number}`;
}

// ---------- Dry run (M14 shadow run) ----------

export type DryRunResult =
  | { kind: 'not_found' | 'not_a_request' }
  | { kind: 'ask_customer'; missing: Array<{ field: string; why: string }>; lane: DryRunLane | null }
  | { kind: 'hand_to_person'; reason: string; lane: DryRunLane | null; quantity?: DryRunQuantity }
  | { kind: 'no_rate'; note: string | null; lane: DryRunLane; quantity: DryRunQuantity }
  | {
      kind: 'priced';
      lane: DryRunLane;
      options: QuoteOption[];
      recommended: QuoteOption;
      validUntil: string;
      source: 'rate_sheet' | 'rate_memory';
      observationId: string | null;
      /** The chargeable quantity priced (kg, W/M or containers), to compare a per-unit price with. */
      quantity: DryRunQuantity;
    };

export type DryRunQuantity = { qty: number; unit: RateUnit | null };

/** The chargeable quantity of a complete request and its unit; mixed container sizes have no one unit. */
function dryRunQuantity(req: PricingRequest, qty: number): DryRunQuantity {
  return {
    qty: new Set(req.containers.map((c) => c.unit)).size > 1 ? 0 : qty,
    unit:
      req.mode === 'sea_fcl'
        ? (req.containers[0]?.unit ?? null)
        : req.mode === 'air'
          ? 'per_kg'
          : req.mode === 'sea_lcl'
            ? 'per_wm'
            : null,
  };
}

export interface DryRunLane {
  mode: PricingRequest['mode'];
  originCode: string;
  destinationCode: string;
}

/**
 * What the Pricing Officer would have drafted for a past request, on the day it arrived: the same
 * extraction, completeness and hand-to-person rules, rate lookup (sheets, then memory seen before that
 * day) and pricing in code. It runs in a read-only transaction with no Live trace and no queue, so it can
 * write nothing but its ai_calls: no quote row, approval, task, notification or memory (tested).
 */
export async function dryRunQuote(
  deps: Pick<PricingDeps, 'scope' | 'ai' | 'rules' | 'timeZone' | 'anchor' | 'storage' | 'jobId'>,
  input: {
    messageId: string;
    /** The shadow run's currency for the lane (the forwarder's own), else the customer's as usual. */
    currencyFor?: (lane: DryRunLane) => string | null;
    /** Margins learned from the forwarder's quotes before that day, as lane rules (B217). */
    marginRules?: MarginRule[];
  },
): Promise<DryRunResult> {
  return readOnlyTransaction(deps.scope, async (scope) => {
    const { rules } = deps;
    const message = await inboxRepo.getForProcessing(scope, input.messageId);
    if (!message) return { kind: 'not_found' };
    const at = message.receivedAt ?? message.createdAt;
    const today = localDateString(at, deps.timeZone);
    const tenant = await tenantsRepo.getTenant(scope);
    const customer = message.organizationId
      ? await organizationsRepo.getOrganization(scope, message.organizationId)
      : null;
    const extracted = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: 'pricing_officer',
        anchor: deps.anchor ?? null,
      },
      promptKey: 'quote.extract_request',
      input: {
        channel: message.channel === 'whatsapp' ? 'whatsapp' : 'email',
        from: { address: message.fromAddress, name: message.fromName },
        subject: message.subject,
        bodyText: (message.bodyText ?? '').slice(0, 12_000),
        attachmentsText: deps.storage ? await attachmentText(scope, deps.storage, message.id) : null,
        messageDate: `${today} (${dayName(today)})`,
        customer: customer
          ? {
              name: customer.name,
              preferredLanguage:
                customer.preferredLanguage === 'ar'
                  ? 'ar'
                  : customer.preferredLanguage === 'en'
                    ? 'en'
                    : null,
            }
          : null,
      },
      subject: { type: 'message', id: message.id },
      memoryScope: { organizationId: customer?.id ?? null },
      readOnly: true,
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    if (!extracted.ok) {
      if (extracted.error.retryable) throw new Error(`quote.extract_request: ${extracted.error.message}`);
      return { kind: 'hand_to_person', reason: 'The request could not be read automatically', lane: null };
    }
    const e = withoutUngrounded(extracted.data);
    if (!e.isQuoteRequest) return { kind: 'not_a_request' };
    const prepared = prepareRequest(factsOf(e), {
      today,
      workingDays: rules.general.workingDays,
      maxPieceCm: rules.pricing.oversize.maxPieceCm,
      manualDestinations: rules.pricing.manualDestinations,
      alwaysManual: customer?.flags?.alwaysManualQuotes === true,
      requestText: `${message.subject ?? ''}\n${message.bodyText ?? ''}`,
      formatDate: dayText,
    });
    const mode = prepared.request?.mode ?? (e.mode.value && e.mode.value !== 'unknown' ? e.mode.value : null);
    const lane: DryRunLane | null = mode
      ? {
          mode,
          originCode: prepared.request?.originCode ?? resolveLocation(e.origin.value, mode) ?? '',
          destinationCode:
            prepared.request?.destinationCode ?? resolveLocation(e.destination.value, mode) ?? '',
        }
      : null;
    if (prepared.handToPerson) return { kind: 'hand_to_person', reason: prepared.handToPerson, lane };
    if (!prepared.request) return { kind: 'ask_customer', missing: prepared.missing, lane };
    const req = prepared.request;
    const pricedLane = { mode: req.mode, originCode: req.originCode, destinationCode: req.destinationCode };
    const currency =
      input.currencyFor?.(pricedLane) ??
      (await quoteCurrencyFor(
        scope,
        rules,
        customer?.kind === 'customer' ? customer.id : null,
        tenant.currency,
        at,
      ));
    const priced = await priceLane(
      { scope, rules, now: at, timeZone: deps.timeZone },
      {
        req,
        customer: customer ? { id: customer.id, name: customer.name } : null,
        currency,
        tenantCurrency: tenant.currency,
        today,
        asOf: at,
        ...(input.marginRules ? { extraMarginRules: input.marginRules } : {}),
      },
    );
    const quantity = dryRunQuantity(req, chargeableFor(req, rules).qty);
    if (priced.kind === 'error')
      return { kind: 'hand_to_person', reason: priced.message, lane: pricedLane, quantity };
    if (priced.kind === 'no_rate') return { kind: 'no_rate', note: priced.note, lane: pricedLane, quantity };
    const options = await orderedForCustomer(scope, priced.options, customer?.id ?? null, at);
    return {
      kind: 'priced',
      lane: pricedLane,
      options,
      recommended: options.find((o) => o.recommended) ?? options[0]!,
      validUntil: priced.validUntil,
      source: priced.memory.used ? 'rate_memory' : 'rate_sheet',
      observationId: priced.memory.used?.id ?? null,
      quantity: dryRunQuantity(req, priced.chargeable.qty),
    };
  });
}
