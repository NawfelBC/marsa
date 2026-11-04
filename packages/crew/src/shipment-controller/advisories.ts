import { createHash } from 'node:crypto';
import { callAi, type LlmFile, type PromptOutput } from '@marsa/ai';
import {
  ADVISORY_BASES,
  advisoryPlaces,
  impactHeadline,
  matchAdvisory,
  sameCarrier,
  surchargeLines,
  withPassThrough,
  type Advisory,
  type AdvisoryBasis,
  type AdvisoryItem,
  type CargoKind,
  type Impact,
} from '@marsa/core/advisories';
import { containerSizeIn, floorFor, quoteChecks, type QuoteOption } from '@marsa/core/freight';
import { currencyExponent, formatMoney } from '@marsa/core/format';
import { displayOrganizationName } from '@marsa/core/names';
import { addDays, localDateString } from '@marsa/core/time';
import {
  advisoriesRepo,
  filesRepo,
  inboxRepo,
  organizationsRepo,
  pricingRepo,
  quotesRepo,
  tenantsRepo,
  writeAudit,
} from '@marsa/db';
import { preprocessFile } from '@marsa/integrations';
import { proposeQuote, type PricingDeps } from '../pricing-officer/price-quote';
import { attachmentText } from '../shared/attachments';
import { proposeApproval } from '../shared/propose';

// Disruption Watch (M16, B264): a carrier's advisory (an email, an uploaded PDF, pasted text) read by the
// AI into items with their source lines; code places the ports, links the carrier, and matches the items
// against the company's sent quotes, active shipments and open supplier offers. Then, once per advisory,
// a notice to each affected customer in code's words and, for a sent quote, a revised quote with the
// carrier's surcharge passed on at cost. Both wait for approval; nothing leaves without it.

export type AdvisoryDeps = PricingDeps;

export type ReadAdvisoryOutcome =
  | { kind: 'not_found' }
  | { kind: 'not_advisory' }
  | { kind: 'failed'; reason: string }
  | { kind: 'read'; headline: string; impacts: number };

type Extraction = PromptOutput<'advisory.extract'>;

const nothingStated = (f: { value: unknown; confidence: number }) => f.value === null || f.confidence === 0;

/** The advisory's text and, for a scanned PDF, the file itself for the model to read. */
async function sourceOf(
  deps: AdvisoryDeps,
  row: NonNullable<Awaited<ReturnType<typeof advisoriesRepo.getAdvisory>>>,
): Promise<{
  from: string | null;
  subject: string | null;
  text: string;
  attachmentsText: string | null;
  files: LlmFile[];
} | null> {
  const { scope, storage } = deps;
  if (row.messageId) {
    const m = await inboxRepo.getForProcessing(scope, row.messageId);
    if (!m) return null;
    return {
      from: m.fromName ?? m.fromAddress,
      subject: m.subject,
      text: (m.bodyText ?? '').slice(0, 12_000),
      attachmentsText: storage ? await attachmentText(scope, storage, m.id) : null,
      files: [],
    };
  }
  if (row.fileId && storage) {
    const file = await filesRepo.getFile(scope, row.fileId);
    const stored = file ? await storage.get(file.storageKey) : null;
    const prepared = stored ? await preprocessFile(stored.bytes) : null;
    if (!file || !prepared?.ok) return null;
    const text = prepared.value.pageTexts?.join('\n').trim() ?? '';
    // A scan has no text layer: the model reads the page itself, and code checks what it can.
    const files: LlmFile[] = text
      ? []
      : [
          {
            fileId: file.id,
            sha256: createHash('sha256').update(prepared.value.ai.bytes).digest('hex'),
            mimeType: prepared.value.ai.mimeType,
            bytes: async () => prepared.value.ai.bytes,
          },
        ];
    return {
      from: null,
      subject: file.filename,
      text: row.pastedText ?? '',
      attachmentsText: text ? text.slice(0, 20_000) : null,
      files,
    };
  }
  if (row.pastedText)
    return {
      from: null,
      subject: null,
      text: row.pastedText.slice(0, 20_000),
      attachmentsText: null,
      files: [],
    };
  return null;
}

/** The AI's items as code's (B264): amounts in minor units only when the text shows them, places placed. */
export function itemsOf(x: Extraction): AdvisoryItem[] {
  return x.items.map((i) => {
    const currency = i.currency.value?.toUpperCase() ?? null;
    const amount = i.amount.value;
    const places = advisoryPlaces(i.ports);
    const said = (ADVISORY_BASES as readonly string[]).includes(i.basis.value ?? '')
      ? (i.basis.value as AdvisoryBasis)
      : 'unknown';
    // A table row by container type ("EMS 20' Dry"): its size, read by code, is the basis.
    const size = containerSizeIn(i.description.value);
    const basis: AdvisoryBasis =
      said === 'per_container' && size ? (size === '20' ? 'per_20' : 'per_40') : said;
    // A "Dry" row next to reefer and hazardous rows is for general cargo only, never both.
    const cargo =
      i.cargoTypes.length === 0 && /\bdry\b/i.test(i.description.value ?? '')
        ? (['general'] as CargoKind[])
        : (i.cargoTypes as CargoKind[]);
    return {
      change: i.change,
      title: i.description.value ?? 'Change',
      amountMinor:
        amount !== null && currency && /^[A-Z]{3}$/.test(currency)
          ? Math.round(amount * 10 ** currencyExponent(currency))
          : null,
      currency: amount !== null ? currency : null,
      basis,
      ports: places.ports,
      ...(places.unplaced.length ? { unplaced: places.unplaced } : {}),
      cargo,
      effectiveDate: nothingStated(i.effectiveDate) ? null : i.effectiveDate.value,
      source: i.amount.source.quote ?? i.description.source.quote,
      // An existing surcharge raised, lowered or withdrawn: named, never added as a new charge.
      ...(i.change === 'surcharge' &&
      /\b(increas|reduc|decreas|revis|withdraw|cancel|remov|lower|adjust|amend|no longer)/i.test(
        `${i.description.value ?? ''} ${i.description.source.quote ?? ''}`,
      )
        ? { adjusts: true }
        : {}),
    };
  });
}

/** Reads one advisory (B264): the AI lists the changes, code links the carrier and stores the reading. */
export async function readAdvisory(
  deps: AdvisoryDeps,
  input: { advisoryId: string },
): Promise<ReadAdvisoryOutcome> {
  const { scope, now } = deps;
  const row = await advisoriesRepo.getAdvisory(scope, input.advisoryId);
  if (!row) return { kind: 'not_found' };
  const source = await sourceOf(deps, row);
  if (!source) {
    await advisoriesRepo.saveReading(scope, row.id, { status: 'failed', error: 'Nothing to read', now });
    return { kind: 'failed', reason: 'Nothing to read' };
  }
  const read = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'shipment_controller',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'advisory.extract',
    input: {
      from: source.from,
      subject: source.subject,
      text: source.text,
      attachmentsText: source.attachmentsText,
      today: localDateString(now, deps.timeZone),
    },
    ...(source.files.length ? { files: source.files } : {}),
    subject: { type: 'advisory', id: row.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!read.ok) {
    if (read.error.retryable) throw new Error(`advisory.extract: ${read.error.message}`);
    await advisoriesRepo.saveReading(scope, row.id, { status: 'failed', error: read.error.message, now });
    return { kind: 'failed', reason: read.error.message };
  }
  const x = read.data;
  if (!x.isAdvisory) {
    await advisoriesRepo.saveReading(scope, row.id, { status: 'not_advisory', now });
    return { kind: 'not_advisory' };
  }
  // The carrier as the company knows it: its own organisation's name when one matches.
  const said = x.carrier.value ?? source.from ?? 'Carrier';
  const known = (await advisoriesRepo.carrierCandidates(scope)).find((c) => sameCarrier(c.name, said));
  const items = itemsOf(x);
  await advisoriesRepo.saveReading(scope, row.id, {
    status: 'read',
    carrierName: known?.name ?? said,
    carrierOrgId: known?.id ?? null,
    title: x.title.value ?? source.subject,
    advisoryDate: nothingStated(x.advisoryDate) ? null : x.advisoryDate.value,
    effectiveDate: nothingStated(x.effectiveDate) ? null : x.effectiveDate.value,
    items: items as unknown as Array<Record<string, unknown>>,
    error: null,
    now,
  });
  const impact = await advisoryImpact(deps, row.id);
  await writeAudit(scope, {
    action: 'advisory.read',
    summary: `Shipment Controller read ${known?.name ?? said}'s advisory: ${impact?.headline ?? 'nothing matched'}`,
    subjectType: 'advisory',
    subjectId: row.id,
    feed: true,
  });
  return { kind: 'read', headline: impact?.headline ?? '', impacts: impact?.impacts.length ?? 0 };
}

/** The advisory as code's `Advisory`, from its stored reading. */
export function advisoryOf(row: {
  carrierName: string | null;
  advisoryDate: string | null;
  effectiveDate: string | null;
  items: unknown;
}): Advisory {
  return {
    carrierName: row.carrierName ?? '',
    advisoryDate: row.advisoryDate,
    effectiveDate: row.effectiveDate,
    items: (Array.isArray(row.items) ? row.items : []) as AdvisoryItem[],
  };
}

/** Who the advisory affects today (live, so a quote accepted since drops off), and the headline. */
export async function advisoryImpact(
  deps: Pick<AdvisoryDeps, 'scope' | 'rules' | 'now' | 'timeZone'>,
  advisoryId: string,
  /** Loaded once for a list of advisories (the timeline). */
  preloaded?: Awaited<ReturnType<typeof advisoriesRepo.matchSubjects>>,
): Promise<{ advisory: Advisory; impacts: Impact[]; headline: string; currency: string } | null> {
  const { scope, rules } = deps;
  const row = await advisoriesRepo.getAdvisory(scope, advisoryId);
  if (!row || row.status !== 'read') return null;
  const advisory = advisoryOf(row);
  const today = localDateString(deps.now, deps.timeZone);
  const tenant = await tenantsRepo.getTenant(scope);
  const subjects =
    preloaded ?? (await advisoriesRepo.matchSubjects(scope, { today, timeZone: deps.timeZone }));
  const impacts = matchAdvisory(advisory, subjects, {
    fx: rules.invoices.fx,
    currency: tenant.currency,
    today,
  });
  return {
    advisory,
    impacts,
    headline: impactHeadline(advisory.carrierName, impacts),
    currency: tenant.currency,
  };
}

export type DraftOutcome =
  { kind: 'not_found' | 'already' } | { kind: 'drafted'; notices: number; revisions: number };

/**
 * Once per advisory (B264): a notice to each affected customer, in code's words and in the thread of
 * their quote when there is one, and a revised quote for each sent quote a priced surcharge applies to.
 */
export async function draftAdvisoryActions(
  deps: AdvisoryDeps,
  input: { advisoryId: string },
): Promise<DraftOutcome> {
  const { scope, now } = deps;
  const found = await advisoryImpact(deps, input.advisoryId);
  if (!found) return { kind: 'not_found' };
  // Once per advisory, one run at a time: the claim is taken first (the button and the automatic run
  // never both draft) and released if drafting fails, so the retry finishes it. Each notice has its
  // idempotency key; a revision already open is not drafted again.
  if (!(await advisoriesRepo.markDrafted(scope, input.advisoryId, now))) return { kind: 'already' };
  try {
    return await draftClaimed(deps, input.advisoryId, found);
  } catch (error) {
    await advisoriesRepo.clearDrafted(scope, input.advisoryId);
    throw error;
  }
}

async function draftClaimed(
  deps: AdvisoryDeps,
  advisoryId: string,
  found: NonNullable<Awaited<ReturnType<typeof advisoryImpact>>>,
): Promise<DraftOutcome> {
  const { scope, rules, now } = deps;
  const input = { advisoryId };
  const { advisory, impacts, currency } = found;
  const tenant = await tenantsRepo.getTenant(scope);
  const subjects = await advisoriesRepo.matchSubjects(scope, {
    today: localDateString(now, deps.timeZone),
    timeZone: deps.timeZone,
  });

  // Revised quotes first, so each notice can say one follows.
  const revised = new Map<string, string>();
  for (const i of impacts.filter((x) => x.subjectType === 'quote')) {
    const q = subjects.quotes.find((x) => x.id === i.subjectId);
    if (!q) continue;
    const child = await reviseForAdvisory(deps, {
      advisoryId: input.advisoryId,
      advisory,
      impact: i,
      containers: q.containers,
    });
    if (child) revised.set(i.subjectId, child);
  }

  const byCustomer = new Map<string, Impact[]>();
  for (const i of impacts) {
    if (!i.customerId) continue;
    byCustomer.set(i.customerId, [...(byCustomer.get(i.customerId) ?? []), i]);
  }
  let notices = 0;
  for (const [customerId, list] of byCustomer) {
    const customer = await organizationsRepo.getOrganization(scope, customerId);
    if (!customer) continue;
    const to = await recipientFor(deps, customerId, list);
    if (!to) continue;
    const name = displayOrganizationName(customer.name);
    const lines = list.map((i) => {
      const sh = subjects.shipments.find((x) => x.id === i.subjectId);
      const when = sh
        ? sh.departed
          ? sh.eta
            ? ` (arriving ${longDay(sh.eta)})`
            : ''
          : sh.etd
            ? ` (sailing ${longDay(sh.etd)})`
            : ''
        : '';
      const what = i.subjectType === 'quote' ? `Our quote ${i.label}` : `Shipment ${i.label}${when}`;
      const cost = i.impactMinor ? `, about ${formatMoney(i.impactMinor, currency)}` : '';
      const next = revised.has(i.subjectId) ? ' A revised quote follows separately.' : '';
      return `- ${what}: ${i.reasons.join('; ')}${cost}.${next}`;
    });
    const body = [
      `Dear ${to.name ?? `${name} team`},`,
      '',
      `${advisory.carrierName} has announced changes that affect your cargo with us:`,
      '',
      ...lines,
      '',
      ...(rules.procurement.surchargeClause ? [rules.procurement.surchargeClause, ''] : []),
      'We will keep you posted if anything else changes. Please let us know if you have any questions.',
      '',
      'Best regards,',
      tenant.name,
    ].join('\n');
    const message = {
      channel: 'email' as const,
      fromMailboxId: to.mailboxId,
      to: [{ email: to.email, name: to.name, contactId: to.contactId }],
      subject: to.subject ?? `${advisory.carrierName} update: what it means for your cargo`,
      body,
      language: 'en' as const,
      ...(to.inReplyToMessageId ? { inReplyToMessageId: to.inReplyToMessageId } : {}),
    };
    await proposeApproval(
      { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
      {
        crewRoleKey: 'shipment_controller',
        kind: 'send_email',
        title: `Tell ${name} about ${advisory.carrierName}'s update`,
        summary: list.map((i) => i.label).join(', '),
        payload: { message },
        evidence: {
          advisoryId: input.advisoryId,
          carrier: advisory.carrierName,
          affected: list.map((i) => ({ label: i.label, reasons: i.reasons, impactMinor: i.impactMinor })),
        },
        subjectType: 'advisory',
        subjectId: input.advisoryId,
        organizationId: customerId,
        idempotencyKey: `advisory_notice:${input.advisoryId}:${customerId}`,
        auditSummary: `Shipment Controller drafted a notice to ${name} about ${advisory.carrierName}'s update`,
      },
    );
    notices += 1;
  }
  return { kind: 'drafted', notices, revisions: revised.size };
}

/** Who hears about it: the person who asked for the quote, in its thread; else the customer's first contact. */
async function recipientFor(
  deps: AdvisoryDeps,
  customerId: string,
  list: Impact[],
): Promise<{
  email: string;
  name: string | null;
  contactId: string | null;
  mailboxId: string | null;
  subject: string | null;
  inReplyToMessageId: string | null;
} | null> {
  const { scope } = deps;
  for (const i of list.filter((x) => x.subjectType === 'quote')) {
    const q = await quotesRepo.getQuoteDetail(scope, i.subjectId);
    const m = q?.requestMessageId ? await inboxRepo.getForProcessing(scope, q.requestMessageId) : null;
    if (m?.channel === 'email' && m.fromAddress)
      return {
        email: m.fromAddress,
        name: m.fromName,
        contactId: m.contactId,
        mailboxId: m.mailboxId,
        subject: `Re: ${m.subject ?? q!.number}`,
        inReplyToMessageId: m.id,
      };
  }
  const contact = (await organizationsRepo.listContacts(scope, customerId)).find((c) => c.email);
  const org = await organizationsRepo.getOrganization(scope, customerId);
  const email = contact?.email ?? org?.emails?.[0] ?? null;
  if (!email) return null;
  return {
    email,
    name: contact?.name ?? null,
    contactId: contact?.id ?? null,
    mailboxId:
      (await tenantsRepo.mailboxFor(scope, 'operations')) ?? (await tenantsRepo.mailboxFor(scope, 'general')),
    subject: null,
    inReplyToMessageId: null,
  };
}

/**
 * A revised quote for a sent quote (B264): each option on the advisory's carrier gets the surcharge as a
 * line at cost; the margin does not change. Null when no surcharge has an amount code can count.
 */
async function reviseForAdvisory(
  deps: AdvisoryDeps,
  input: {
    advisoryId: string;
    advisory: Advisory;
    impact: Impact;
    containers: Array<{ type: string; count: number }>;
  },
): Promise<string | null> {
  const { scope, rules, now } = deps;
  const quote = await quotesRepo.getQuoteDetail(scope, input.impact.subjectId);
  if (!quote?.mode || !quote.originCode || !quote.destinationCode || !quote.requestMessageId) return null;
  // A revision already open (this advisory's from a failed run, or another one): no second one, and the
  // notice does not promise one.
  if (await quotesRepo.openRevisionOf(scope, quote.id)) return null;
  const message = await inboxRepo.getForProcessing(scope, quote.requestMessageId);
  if (!message) return null;
  const options = quote.options as unknown as QuoteOption[];
  const freightVat = (o: QuoteOption) => o.lines.find((l) => l.code === 'FRT')?.vatCategory ?? 'zero';
  const revisedOptions = options.map((o) =>
    sameCarrier(o.carrier, input.advisory.carrierName)
      ? withPassThrough(
          o,
          surchargeLines(input.advisory, input.impact.items, input.containers, {
            fx: rules.invoices.fx,
            currency: o.currency,
            vatCategory: freightVat(o),
          }),
        )
      : o,
  );
  if (revisedOptions.every((o, n) => o === options[n])) return null;
  const tenant = await tenantsRepo.getTenant(scope);
  const child = await quotesRepo.createQuote(scope, {
    customerId: quote.customerId,
    contactId: quote.contactId,
    requestMessageId: message.id,
    requestReceivedAt: message.receivedAt,
    shipmentId: quote.shipmentId,
    sourceChannel: quote.sourceChannel,
    currency: quote.currency ?? tenant.currency,
    parentQuoteId: quote.id,
    now,
  });
  await quotesRepo.saveQuoteRequest(scope, child.id, {
    mode: quote.mode,
    direction: quote.direction,
    originCode: quote.originCode,
    originName: quote.originName,
    destinationCode: quote.destinationCode,
    destinationName: quote.destinationName,
    cargo: quote.cargo as Record<string, unknown>,
    extractedEvidence: {},
    chargeableWeightKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
    status: 'pricing',
    now,
  });
  const floor = floorFor(
    await pricingRepo.marginRulesOf(scope),
    {
      mode: quote.mode,
      customerId: quote.customerId,
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
    },
    rules.pricing.minimumMarginPercent,
  );
  // The parent's validity; one sent without a date gets the company's usual validity from today.
  const validUntil =
    quote.validUntil ??
    (revisedOptions[0]!.rateValidTo ||
      addDays(localDateString(now, deps.timeZone), rules.pricing.quoteValidityDays));
  const cargo = quote.cargo as Record<string, unknown>;
  const customer = quote.customerName ? displayOrganizationName(quote.customerName) : 'Customer';
  const outcome = await proposeQuote(deps, {
    quote: child,
    message,
    customer: quote.customerId ? { id: quote.customerId, name: customer } : null,
    language: message.language === 'ar' ? 'ar' : 'en',
    tenantName: tenant.name,
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    summary: `${quote.originName ?? quote.originCode} to ${quote.destinationName ?? quote.destinationCode}, revised for ${input.advisory.carrierName}'s new surcharge`,
    options: revisedOptions,
    validUntil,
    checks: quoteChecks({
      readyDate: typeof cargo.readyDate === 'string' ? cargo.readyDate : localDateString(now, deps.timeZone),
      validUntil,
      options: revisedOptions,
      isHazardous: cargo.isHazardous === true,
      specialHandling: false,
      chargeableFormula: '',
      floorPercent: floor,
      customerName: quote.customerName,
      payloadWarning: null,
    }),
    chargeable: {
      formula: '',
      chargeableKg: quote.chargeableWeightKg === null ? null : Number(quote.chargeableWeightKg),
    },
    assumptions: [`Includes ${input.advisory.carrierName}'s new surcharge as the carrier charges it`],
    evidence: { revisionOf: quote.number, advisoryId: input.advisoryId, reasons: input.impact.reasons },
    confidence: null,
    fallbackAiCallId: null,
  });
  if (outcome.kind !== 'drafted') return null;
  await writeAudit(scope, {
    action: 'quote.revised',
    summary: `Pricing Officer revised ${quote.number} as ${child.number} for ${input.advisory.carrierName}'s update`,
    subjectType: 'quote',
    subjectId: child.id,
    details: { parent: quote.number, advisoryId: input.advisoryId },
    feed: true,
  });
  return child.id;
}

/** "29 Oct": the notice's dates in plain words. */
const longDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${iso}T00:00:00Z`),
  );
