import { draftLanguage } from '@marsa/core/drafts';
import { locodeName } from '@marsa/core/locodes';
import { callAi, type AiRuntime } from '@marsa/ai';
import type { Mode } from '@marsa/core/enums';
import {
  addBusinessHours,
  cargoTypesOf,
  declinesWork,
  hasContactForLeg,
  LEG_LABEL,
  legPlanText,
  planLegs,
  rankSuppliers,
  rateRequestFacts,
  servicesFor,
  SUPPLIER_TYPE_LABEL,
  supplierTypeOf,
  type Leg,
  type LegKey,
  type LegPlan,
  type LegPlanChoice,
  type RankedSupplier,
  type ContactRouting,
  type PlannedLeg,
  type RequestCargo,
  type RouteNeed,
  type ServiceTag,
  type SupplierCandidate,
  routeSupplier,
} from '@marsa/core/freight';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import {
  approvalsRepo,
  quotesRepo,
  rateRequestsRepo,
  supplierContactsRepo,
  tenantsRepo,
  usersRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { FileStorage, Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { recordTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Procurement Officer asks partners (02 §3.7 steps 1–3): the partners covering the destination, one
// request each worded by the AI (`rates.draft_request`) with the reference `[RR-<n>]` in the subject (D28)
// and the reply deadline in business hours, all in one `send_rate_requests` approval (the approver can
// untick partners). Nothing is sent from here.

export interface ProcurementDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
  /** Where attachments are kept: a partner's reply in an attached sheet or PDF is read from here. */
  storage?: FileStorage;
  /** Queues the executor for a reminder a policy approved (see proposeApproval). */
  execute?: (approvalId: string) => Promise<void>;
}

export type RequestRatesOutcome =
  | { kind: 'not_found' | 'already_requested'; rateRequestId: string | null }
  | { kind: 'handed_to_person'; reason: string }
  | { kind: 'drafted'; rateRequestId: string; ref: string; approvalId: string; partners: number };

/** "14:00 Dubai time today", "10:00 Dubai time tomorrow", "09:00 Dubai time Monday"; or in Arabic. */
export function deadlineText(
  deadline: Date,
  now: Date,
  timeZone: string,
  city = 'Dubai',
  language: 'en' | 'ar' = 'en',
): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(deadline);
  const day = localDateString(deadline, timeZone);
  const today = localDateString(now, timeZone);
  const tomorrow = localDateString(new Date(now.getTime() + 86_400_000), timeZone);
  if (language === 'ar') {
    const when =
      day === today
        ? 'اليوم'
        : day === tomorrow
          ? 'غداً'
          : new Intl.DateTimeFormat('ar', { weekday: 'long', timeZone }).format(deadline);
    return `${time} بتوقيت ${city === 'Dubai' ? 'دبي' : city} ${when}`;
  }
  const when =
    day === today
      ? 'today'
      : day === tomorrow
        ? 'tomorrow'
        : new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone }).format(deadline);
  return `${time} ${city} time ${when}`;
}

/** A draft older than this with no approval is a failed run, not one still drafting. */
const STALE_DRAFT_MS = 15 * 60_000;

export async function requestRates(
  deps: ProcurementDeps,
  input: { quoteId: string; why?: string | null; plan?: LegPlanChoice | null },
): Promise<RequestRatesOutcome> {
  const { scope, rules, now } = deps;
  const quote = await quotesRepo.getQuoteDetail(scope, input.quoteId);
  if (!quote || !quote.destinationCode || !quote.mode) return { kind: 'not_found', rateRequestId: null };
  const open = await rateRequestsRepo.requestForQuote(scope, quote.id);
  if (open && open.status !== 'closed') {
    // A draft whose approval never came to be (a failed run) is drafted again; one in play is not, nor
    // one another run is still drafting (its approval comes when the AI drafts are done).
    const stale =
      open.status === 'drafted' &&
      now.getTime() - open.createdAt.getTime() > STALE_DRAFT_MS &&
      !(await rateRequestsRepo.hasLiveApproval(scope, open.id));
    if (!stale) return { kind: 'already_requested', rateRequestId: open.id };
    await rateRequestsRepo.updateRequest(scope, open.id, { status: 'closed', now });
  }

  // The legs to price and who prices each (B260), then the suppliers for each leg (B251): the partner list
  // and every carrier or supplier that has sent a price, ranked for that leg.
  const tenantRow = await tenantsRepo.getTenant(scope);
  const cargoIn = (quote.cargo ?? {}) as Record<string, unknown>;
  const plan = planLegs(
    {
      mode: quote.mode,
      direction: quote.direction ?? 'export',
      incoterm: typeof cargoIn.incoterm === 'string' ? cargoIn.incoterm : null,
      serviceScope: typeof cargoIn.serviceScope === 'string' ? cargoIn.serviceScope : null,
      originCountry: (quote.originCode ?? '').slice(0, 2),
      destinationCountry: quote.destinationCode.slice(0, 2),
      homeCountry: tenantRow.country,
      ownTariff: rules.procurement.ownTariff,
    },
    input.plan ?? {},
  );
  // Ports by name ("Jebel Ali → Rotterdam"), not the customer's words ("our warehouse in Jebel Ali").
  // The port's name only where the customer's words name it: "Nairobi" for a door there stays Nairobi.
  const placeName = (code: string | null, said: string | null) => {
    const port = locodeName(code);
    return port && (!said || said.toLowerCase().includes(port.toLowerCase())) ? port : (said ?? code ?? '');
  };
  const originName = placeName(quote.originCode, quote.originName);
  const destinationName = placeName(quote.destinationCode, quote.destinationName);
  const laneName = `${originName} → ${destinationName}`;
  const candidates = (await rateRequestsRepo.supplierCandidates(scope)).filter((c) => c.emails.length > 0);
  // Each supplier's people (B271): a supplier with a contact set up for a leg ranks up for it, and each
  // picked supplier's leg goes to the contact(s) that fit it, with the reason.
  const contactsOf = await supplierContactsRepo.routableContacts(
    scope,
    candidates.map((c) => c.id),
  );
  const routeBase = routeBaseOf(quote, cargoIn, tenantRow.country);
  const needFor = (leg: PlannedLeg): RouteNeed => ({ ...routeBase, leg: leg.key, covers: leg.covers });
  const picked = pickForLegs(plan, candidates.map(toCandidate), {
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    cargo: cargoIn,
    perRequest: rules.procurement.partnersPerRequest,
    laneName,
    hasContactForLeg: (id, leg) => hasContactForLeg(contactsOf.get(id), needFor(leg)),
    declines: (id, leg) => declinesWork(contactsOf.get(id), needFor(leg)),
  });
  if (picked.handToPerson) {
    await quotesRepo.setQuoteStatus(scope, quote.id, {
      status: 'draft',
      handedToPersonReason: picked.handToPerson,
      now,
    });
    await writeAudit(scope, {
      action: 'quote.handed_to_person',
      summary: `Procurement Officer handed ${quote.number} to a person: ${picked.handToPerson}`,
      subjectType: 'quote',
      subjectId: quote.id,
      feed: true,
    });
    return { kind: 'handed_to_person', reason: picked.handToPerson };
  }
  const routing = new Map<string, ContactRouting>(
    picked.suppliers.map((p) => {
      const info = candidates.find((c) => c.id === p.id)!;
      const leg = plan.legs.find((l) => l.key === p.leg)!;
      return [p.id, routeSupplier(info, contactsOf.get(p.id), needFor(leg))];
    }),
  );
  // A supplier no contact fits (and with no default) is kept for a person to pick, not asked (B271).
  const askable = picked.suppliers.filter((p) => routing.get(p.id)!.kind !== 'needs_pick');
  if (askable.length === 0) {
    const reason = 'No contact to ask: every supplier picked needs a person to choose the contact';
    await quotesRepo.setQuoteStatus(scope, quote.id, { status: 'draft', handedToPersonReason: reason, now });
    await writeAudit(scope, {
      action: 'quote.handed_to_person',
      summary: `Procurement Officer handed ${quote.number} to a person: ${reason}`,
      subjectType: 'quote',
      subjectId: quote.id,
      feed: true,
    });
    return { kind: 'handed_to_person', reason };
  }
  const planText = legPlanText(plan, quote.mode, tenantRow.country);

  const g = rules.general;
  const deadline = addBusinessHours(now, rules.procurement.responseDeadlineBusinessHours, {
    timeZone: deps.timeZone,
    workingDays: g.workingDays,
    publicHolidays: g.publicHolidays,
    workdayStart: g.workdayStart,
    workdayEnd: g.workdayEnd,
  });
  const cargo = quote.cargo as Record<string, unknown>;
  const lane = {
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    origin: originName,
    destination: destinationName,
    ...(input.why ? { why: input.why } : {}),
  };
  let request: { id: string; ref: string };
  try {
    request = await rateRequestsRepo.createRateRequest(scope, {
      quoteId: quote.id,
      lane,
      cargo,
      deadlineAt: deadline,
      partnerIds: picked.suppliers.map((p) => p.id),
      reasons: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.reason])),
      legs: plan as unknown as Record<string, unknown>,
      legOf: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.leg])),
      contactOf: Object.fromEntries(
        picked.suppliers.map((p) => [p.id, routing.get(p.id)!.picks[0]?.id ?? null]),
      ),
      routingOf: Object.fromEntries(
        picked.suppliers.map((p) => [p.id, routing.get(p.id)! as unknown as Record<string, unknown>]),
      ),
      needsPick: picked.suppliers.filter((p) => routing.get(p.id)!.kind === 'needs_pick').map((p) => p.id),
      now,
    });
  } catch (e) {
    // Another run (a click while pricing asked) opened the request first: one batch, not two.
    if (!rateRequestsRepo.openRequestTaken(e)) throw e;
    const taken = await rateRequestsRepo.requestForQuote(scope, quote.id);
    return { kind: 'already_requested', rateRequestId: taken?.id ?? null };
  }
  const requests = [];
  let firstAiCall: string | null = null;
  let ctx: DraftContext | null = null;
  for (const supplier of askable) {
    const info = candidates.find((c) => c.id === supplier.id)!;
    ctx = await draftContext(deps, {
      language: draftLanguage(rules, info.preferredLanguage),
      quote,
      lane,
      cargo,
      ref: request.ref,
      deadline,
      leg: supplier.leg,
      multiLeg: plan.legs.length > 1,
    });
    const drafted = await draftOne(deps, ctx, info, quote.id, routing.get(supplier.id)!);
    firstAiCall ??= drafted.aiCallId;
    requests.push(drafted.request);
  }
  const deadlineWords = deadlineText(deadline, deps.now, deps.timeZone);
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'procurement_officer',
      kind: 'send_rate_requests',
      title: `Ask ${requests.length} suppliers for rates: ${lane.origin} → ${lane.destination}`,
      summary: `${quote.number} · reply by ${deadlineWords}`,
      payload: { rateRequestId: request.id, requests },
      evidence: {
        ref: request.ref,
        partners: picked.suppliers.map((p) => p.name),
        reasons: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.reason])),
        legOf: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.leg])),
        contacts: Object.fromEntries(picked.suppliers.map((p) => [p.id, routing.get(p.id)!])),
        plan,
        planText,
        why: input.why ?? null,
        deadline: deadline.toISOString(),
      },
      subjectType: 'rate_request',
      subjectId: request.id,
      shipmentId: quote.shipmentId,
      idempotencyKey: `send_rate_requests:${request.id}`,
      aiCallId: firstAiCall,
      auditSummary: `Procurement Officer drafted ${requests.length} rate requests for ${quote.number} (${request.ref})`,
    },
  );
  await recordTask(
    scope,
    {
      roleKey: 'procurement_officer',
      kind: 'rates.request',
      title: `${quote.number} · ${lane.origin} → ${lane.destination}`,
      subjectType: 'quote',
      subjectId: quote.id,
      href: `/app/quotes/${quote.id}`,
      steps: [
        { label: input.why ?? `No rate on file for ${lane.origin} → ${lane.destination}`, stage: 'rule' },
        {
          label: `${requests.length} suppliers picked · ${picked.suppliers.map((p) => p.name).join(', ')}`,
          stage: 'rule',
        },
        { label: planText, stage: 'rule' },
        { label: contactsText(picked.suppliers, routing), stage: 'rule' },
        { label: `${requests.length} rate requests drafted · reply by ${deadlineWords}`, stage: 'draft' },
      ],
      summary: 'Waiting for your approval to send',
      approvalId: result.id,
    },
    deps.log,
  );
  await writeAudit(scope, {
    action: 'rate_request.drafted',
    summary: `Procurement Officer requested ${requests.length} supplier rates (${lane.destination})`,
    subjectType: 'quote',
    subjectId: quote.id,
    details: { rateRequestId: request.id, ref: request.ref, approvalId: result.id },
    feed: true,
  });
  return {
    kind: 'drafted',
    rateRequestId: request.id,
    ref: request.ref,
    approvalId: result.id,
    partners: requests.length,
  };
}

type Candidate = Awaited<ReturnType<typeof rateRequestsRepo.supplierCandidates>>[number];

const toCandidate = (c: Candidate): SupplierCandidate => ({
  id: c.id,
  name: c.name,
  type: supplierTypeOf(c.tags, c.kind),
  country: c.country,
  tags: c.tags,
  preferred: c.tags.includes('preferred'),
  lanes: c.lanes,
  asked: c.asked,
  answered: c.answered,
  medianReplyHours: c.medianReplyHours,
  compared: c.compared,
  cheapest: c.cheapest,
});

/** Where the lane starts and ends for routing: a port or city code, else the home country on its side. */
export function routeBaseOf(
  quote: {
    mode: Mode | null;
    originCode: string | null;
    destinationCode: string | null;
    direction?: string | null;
  },
  cargo: Record<string, unknown>,
  homeCountry: string,
): Omit<RouteNeed, 'leg' | 'covers'> {
  const country = (code: string | null, home: boolean) => code?.slice(0, 2) ?? (home ? homeCountry : null);
  const exportFromHome = (quote.direction ?? 'export') === 'export';
  return {
    mode: quote.mode ?? 'sea_fcl',
    origin: { code: quote.originCode, country: country(quote.originCode, exportFromHome) },
    destination: { code: quote.destinationCode, country: country(quote.destinationCode, !exportFromHome) },
    cargo: cargoTypesOf(cargo),
  };
}

/** "Contacts: Gulfstream → Rashid Al Marri; Creek → Export desk; 1 needs a person to pick". */
function contactsText(
  suppliers: Array<{ id: string; name: string }>,
  routing: Map<string, ContactRouting>,
): string {
  const parts = suppliers.flatMap((s) => {
    const r = routing.get(s.id);
    if (!r || r.kind === 'needs_pick') return [];
    const who = r.picks.map((p) => p.name).join(' and ');
    return who === s.name ? [] : [`${s.name} → ${who}${r.kind === 'fallback' ? ' (fallback)' : ''}`];
  });
  const picks = suppliers.filter((s) => routing.get(s.id)?.kind === 'needs_pick').length;
  const shown = parts.slice(0, 4).join('; ') + (parts.length > 4 ? `; ${parts.length - 4} more` : '');
  const text = [
    parts.length ? `Contacts: ${shown}` : 'Each supplier’s default contact',
    picks ? `${picks} need${picks === 1 ? 's' : ''} a person to pick the contact` : null,
  ]
    .filter(Boolean)
    .join('; ');
  return text;
}

interface DraftContext {
  /** The supplier's language: code's own words in the request are in it (facts, ask, service, deadline). */
  language: 'en' | 'ar';
  lane: { origin: string; destination: string; mode: string };
  cargoText: string;
  scope: string;
  service: string;
  facts: Array<{ label: string; value: string }>;
  ask: string[];
  deadlineWords: string;
  tag: string;
  signature: string;
}

async function draftContext(
  deps: ProcurementDeps,
  input: {
    language: 'en' | 'ar';
    quote: { mode: string | null };
    lane: { origin: string; destination: string };
    cargo: Record<string, unknown>;
    ref: string;
    deadline: Date;
    leg?: LegKey;
    /** Other legs are priced apart (B260): the freight is then port to port. */
    multiLeg?: boolean;
  },
): Promise<DraftContext> {
  const tenant = await tenantsRepo.getTenant(deps.scope);
  const { cargo } = input;
  const mode = input.quote.mode ?? 'sea_fcl';
  const leg = input.leg ?? 'main';
  const portToPort = leg === 'main' && input.multiLeg === true;
  const facts0 = requestCargoOf(cargo, mode);
  const { language } = input;
  const { facts, ask } = rateRequestFacts(
    portToPort ? { ...facts0, scope: 'port to port' } : facts0,
    leg,
    language,
  );
  const scope = portToPort ? 'port to port' : scopeText(cargo);
  return {
    language,
    lane: { ...input.lane, mode: (language === 'ar' ? MODE_WORDS_AR : MODE_WORDS)[mode] ?? mode },
    cargoText: cargoSummary(cargo),
    scope: language === 'ar' ? (SCOPE_AR[scope] ?? scope) : scope,
    service: legService(leg, cargo, input.lane, mode, portToPort, language),
    facts,
    ask,
    deadlineWords: deadlineText(input.deadline, deps.now, deps.timeZone, 'Dubai', language),
    tag: `[${input.ref}]`,
    signature: await procurementSignature(deps.scope, deps.rules, tenant.name),
  };
}

/** The cargo as stored on the quote, as a rate request states it. */
export function requestCargoOf(cargo: Record<string, unknown>, mode: string): RequestCargo {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const dg = (cargo.dg ?? null) as {
    unNumber?: string | null;
    dgClass?: string | null;
    packingGroup?: string | null;
  } | null;
  const hazardous = cargo.isHazardous === true || Boolean(str(cargo.unNumber)) || Boolean(dg?.unNumber);
  return {
    mode,
    scope: scopeText(cargo),
    incoterm: str(cargo.incoterm),
    commodity: str(cargo.commodity),
    pieces: num(cargo.pieces),
    packageType: str(cargo.packageType),
    grossWeightKg: num(cargo.grossWeightKg),
    volumeCbm: num(cargo.volumeCbm),
    dimensions: Array.isArray(cargo.dimensions)
      ? (cargo.dimensions as Array<{ l: number; w: number; h: number; unit?: string; qty: number }>)
      : [],
    containers: Array.isArray(cargo.containers)
      ? (cargo.containers as Array<{ type: string; count: number }>)
      : [],
    dg: hazardous
      ? {
          unNumber: dg?.unNumber ?? str(cargo.unNumber),
          dgClass: dg?.dgClass ?? null,
          packingGroup: dg?.packingGroup ?? null,
        }
      : null,
    temperatureControlled: cargo.temperatureControlled === true,
    readyDay:
      cargo.readyDateStated === false || typeof cargo.readyDate !== 'string'
        ? null
        : readyDayText(cargo.readyDate),
  };
}

const readyDayText = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${iso}T00:00:00Z`))
    .replace(',', '');

/** One supplier's request: worded by the AI in the style of the last email to them, or written by code. */
async function draftOne(
  deps: ProcurementDeps,
  ctx: DraftContext,
  info: Candidate,
  quoteId: string,
  routing: ContactRouting,
): Promise<{
  request: { partnerOrganizationId: string; message: Record<string, unknown> };
  aiCallId: string | null;
}> {
  const { scope } = deps;
  const { language } = ctx;
  // A named person is greeted by name; a company mailbox (a contact named after the company) is not.
  const person =
    routing.picks.length === 1 && routing.picks[0]!.name !== info.name ? routing.picks[0]!.name : null;
  const styleSample = await rateRequestsRepo.styleSampleFor(scope, info.emails);
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'procurement_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'rates.draft_request',
    input: {
      partner: {
        name: info.name,
        contactName: person,
        language,
        type: SUPPLIER_TYPE_LABEL[supplierTypeOf(info.tags, info.kind)],
      },
      lane: {
        origin: ctx.lane.origin,
        destination: ctx.lane.destination,
        scope: ctx.scope,
        mode: ctx.lane.mode,
      },
      cargo: ctx.cargoText,
      service: ctx.service,
      facts: ctx.facts,
      ask: ctx.ask,
      deadline: ctx.deadlineWords,
      requestRef: ctx.tag,
      signature: ctx.signature,
      styleSample,
    },
    subject: { type: 'quote', id: quoteId },
    memoryScope: { organizationId: info.id },
    // Offline, a request no recording matches (a person's "Get fresh rates" on another lane) is the
    // written request below; the deadline and the reference alone never cause a miss (B269).
    fallbackWhenNotRecorded: true,
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  const subject = drafted.ok
    ? drafted.data.subject
    : ctx.language === 'ar'
      ? `${ctx.tag} طلب سعر: ${ctx.lane.origin} إلى ${ctx.lane.destination}`
      : `${ctx.tag} Rate request: ${ctx.lane.origin} to ${ctx.lane.destination}`;
  const body = drafted.ok ? drafted.data.body : writtenRequest(info.name, { ...ctx, contactName: person });
  return {
    aiCallId: drafted.ok ? drafted.aiCallId : null,
    request: {
      partnerOrganizationId: info.id,
      message: {
        channel: 'email' as const,
        fromMailboxId: null,
        to: routing.picks.map((p) => ({ email: p.email, name: p.name, contactId: p.id })),
        subject: subject.includes(ctx.tag) ? subject : `${ctx.tag} ${subject}`,
        body,
        language,
      },
    },
  };
}

/** The request in code's words when the AI is not available (offline, or its draft failed the checks). */
export function writtenRequest(
  name: string,
  ctx: Pick<DraftContext, 'lane' | 'facts' | 'ask' | 'deadlineWords' | 'signature'> & {
    language?: 'en' | 'ar';
    /** A named contact (B271): "Dear Rashid Al Marri," instead of the team. */
    contactName?: string | null;
  },
): string {
  if (ctx.language === 'ar')
    return [
      `السادة فريق ${name} المحترمين،`,
      '',
      `نرجو تزويدنا بعرض سعر من ${ctx.lane.origin} إلى ${ctx.lane.destination}:`,
      ...ctx.facts.map((f) => `- ${f.label}: ${f.value}`),
      '',
      'نرجو إرسال عرض شامل يوضح:',
      ...ctx.ask.map((a) => `- ${a}`),
      '',
      `نرجو الرد قبل ${ctx.deadlineWords}.`,
      '',
      ctx.signature,
    ].join('\n');
  return [
    ctx.contactName ? `Dear ${ctx.contactName},` : `Dear ${name} team,`,
    '',
    `Please quote ${ctx.lane.origin} to ${ctx.lane.destination}:`,
    ...ctx.facts.map((f) => `- ${f.label}: ${f.value}`),
    '',
    'Please send an all-in offer showing:',
    ...ctx.ask.map((a) => `- ${a}`),
    '',
    `Please reply by ${ctx.deadlineWords}.`,
    '',
    ctx.signature,
  ].join('\n');
}

/**
 * "Add a supplier" on a batch waiting for approval (B251): their request is drafted like the others and
 * joins the approval. Refused for a supplier already in it or with no email, and once it is decided.
 */
export async function addSupplierToBatch(
  deps: ProcurementDeps,
  input: { approvalId: string; partnerId: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { scope, now } = deps;
  const approval = await approvalsRepo.getApproval(scope, input.approvalId);
  if (
    !approval ||
    approval.kind !== 'send_rate_requests' ||
    approval.status !== 'pending' ||
    !approval.subjectId
  )
    return { ok: false, reason: 'This batch is no longer waiting for approval' };
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, approval.subjectId);
  if (!request?.quoteId) return { ok: false, reason: 'The rate request was not found' };
  const info = (await rateRequestsRepo.supplierCandidates(scope)).find((c) => c.id === input.partnerId);
  if (!info || info.emails.length === 0) return { ok: false, reason: 'This supplier has no email address' };
  const quote = await quotesRepo.getQuoteDetail(scope, request.quoteId);
  if (!quote) return { ok: false, reason: 'The quote was not found' };
  const lane = {
    origin: String(request.lane.origin ?? ''),
    destination: String(request.lane.destination ?? ''),
  };
  // A supplier added by hand prices the freight: the main leg, or the all-in bundle (B260).
  const plan = request.legs as unknown as LegPlan | null;
  const planned = plan?.legs.find((l) => l.key === 'bundle' || l.key === 'main');
  const leg: LegKey = planned?.key ?? 'main';
  const tenantRow = await tenantsRepo.getTenant(scope);
  const routing = routeSupplier(
    info,
    (await supplierContactsRepo.routableContacts(scope, [info.id])).get(info.id),
    { ...routeBaseOf(quote, request.cargo, tenantRow.country), leg, covers: planned?.covers ?? ['main'] },
  );
  if (routing.kind === 'needs_pick')
    return {
      ok: false,
      reason: `${info.name} has no active contact for this leg: set one on its supplier page`,
    };
  const ctx = await draftContext(deps, {
    language: draftLanguage(deps.rules, info.preferredLanguage),
    quote,
    lane,
    cargo: request.cargo,
    ref: request.ref,
    deadline: request.deadlineAt ?? now,
    leg,
    multiLeg: (plan?.legs.length ?? 1) > 1,
  });
  const drafted = await draftOne(deps, ctx, info, quote.id, routing);
  const added = await rateRequestsRepo.addToPendingBatch(scope, {
    approvalId: approval.id,
    rateRequestId: request.id,
    partnerId: info.id,
    reason: 'Added by a person',
    leg,
    contactId: routing.picks[0]?.id ?? null,
    routing: routing as unknown as Record<string, unknown>,
    request: drafted.request,
    now,
  });
  if (!added) return { ok: false, reason: `${info.name} is already in this batch` };
  await writeAudit(scope, {
    action: 'rate_request.supplier_added',
    summary: `${info.name} added to ${request.ref}`,
    subjectType: 'rate_request',
    subjectId: request.id,
    details: { partnerId: info.id, approvalId: approval.id },
  });
  return { ok: true };
}

/**
 * "Change contact" on a batch waiting for approval (B271): a person sends a supplier's request to another
 * of its contacts, or picks one for a supplier no contact fitted. That supplier's request is drafted again
 * for the new person (the greeting names them) and replaces theirs in the approval; nothing is sent until
 * the batch is approved. Refused for a contact of another supplier, an inactive one or one without email.
 */
export async function changeRecipientContact(
  deps: ProcurementDeps,
  input: { approvalId: string; partnerId: string; contactId: string; by: string },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { scope, now } = deps;
  const approval = await approvalsRepo.getApproval(scope, input.approvalId);
  if (
    !approval ||
    approval.kind !== 'send_rate_requests' ||
    approval.status !== 'pending' ||
    !approval.subjectId
  )
    return { ok: false, reason: 'This batch is no longer waiting for approval' };
  const request = await rateRequestsRepo.requestByIdWithQuote(scope, approval.subjectId);
  if (!request?.quoteId) return { ok: false, reason: 'The rate request was not found' };
  const withRecipients = await rateRequestsRepo.requestByRef(scope, request.ref);
  const recipient = withRecipients?.recipients.find((r) => r.partnerId === input.partnerId);
  if (!recipient) return { ok: false, reason: 'This supplier is not in this request' };
  const info = (await rateRequestsRepo.supplierCandidates(scope)).find((c) => c.id === input.partnerId);
  const contact = (await supplierContactsRepo.routableContacts(scope, [input.partnerId]))
    .get(input.partnerId)
    ?.find((c) => c.id === input.contactId);
  if (!info || !contact) return { ok: false, reason: 'That contact does not work for this supplier' };
  if (!contact.active || !contact.email)
    return { ok: false, reason: `${contact.name} is not active or has no email` };
  const quote = await quotesRepo.getQuoteDetail(scope, request.quoteId);
  if (!quote) return { ok: false, reason: 'The quote was not found' };
  const plan = request.legs as unknown as LegPlan | null;
  const leg = recipient.leg as LegKey;
  const routing: ContactRouting = {
    kind: 'override',
    picks: [{ id: contact.id, name: contact.name, email: contact.email, reason: `Picked by ${input.by}` }],
    note: null,
  };
  const ctx = await draftContext(deps, {
    language: draftLanguage(deps.rules, info.preferredLanguage),
    quote,
    lane: { origin: String(request.lane.origin ?? ''), destination: String(request.lane.destination ?? '') },
    cargo: request.cargo,
    ref: request.ref,
    deadline: request.deadlineAt ?? now,
    leg,
    multiLeg: (plan?.legs.length ?? 1) > 1,
  });
  const drafted = await draftOne(deps, ctx, info, quote.id, routing);
  const changed = await rateRequestsRepo.setRecipientContact(scope, {
    approvalId: approval.id,
    rateRequestId: request.id,
    partnerId: info.id,
    contactId: contact.id,
    routing: routing as unknown as Record<string, unknown>,
    request: drafted.request as { partnerOrganizationId: string; message: Record<string, unknown> },
    now,
  });
  if (!changed) return { ok: false, reason: 'This batch was decided meanwhile' };
  await writeAudit(scope, {
    action: 'rate_request.contact_changed',
    summary: `${input.by} sent ${info.name}'s request in ${request.ref} to ${contact.name}`,
    subjectType: 'rate_request',
    subjectId: request.id,
    details: {
      partnerId: info.id,
      contactId: contact.id,
      previousContactId: recipient.contactId,
      approvalId: approval.id,
    },
  });
  return { ok: true };
}

function cargoSummary(cargo: Record<string, unknown>): string {
  const containers = Array.isArray(cargo.containers)
    ? (cargo.containers as Array<{ type: string; count: number }>)
    : [];
  const parts = [
    containers.length ? containers.map((c) => `${c.count} × ${c.type}`).join(' + ') : null,
    typeof cargo.pieces === 'number' ? `${cargo.pieces} pieces` : null,
    typeof cargo.grossWeightKg === 'number' ? `${cargo.grossWeightKg} kg` : null,
    typeof cargo.commodity === 'string' ? cargo.commodity : null,
    typeof cargo.readyDate === 'string' ? `ready ${cargo.readyDate}` : null,
  ];
  return parts.filter(Boolean).join(', ');
}

const MODE_WORDS: Record<string, string> = {
  air: 'air freight',
  sea_fcl: 'sea freight, FCL',
  sea_lcl: 'sea freight, LCL',
  road: 'road freight',
};

const MODE_WORDS_AR: Record<string, string> = {
  air: 'شحن جوي',
  sea_fcl: 'شحن بحري، حاويات كاملة (FCL)',
  sea_lcl: 'شحن بحري، شحنة جزئية (LCL)',
  road: 'نقل بري',
};
const SCOPE_AR: Record<string, string> = {
  'port to door': 'من الميناء إلى الباب',
  'port to port': 'من ميناء إلى ميناء',
};

const scopeText = (cargo: Record<string, unknown>) =>
  cargo.serviceScope === 'door_to_door' || cargo.serviceScope === 'port_to_door'
    ? 'port to door'
    : 'port to port';
const serviceText = (cargo: Record<string, unknown>) =>
  scopeText(cargo) === 'port to door'
    ? 'customs clearance and door delivery'
    : 'freight and destination handling';

export async function procurementSignature(scope: TenantDb, rules: Rules, company: string): Promise<string> {
  const id = rules.escalation.salesUserId ?? rules.escalation.operationsUserId;
  const user = id ? (await usersRepo.listUsers(scope)).find((u) => u.id === id) : null;
  return user ? `${user.name}\n${company}` : company;
}

/**
 * The suppliers for each leg of the plan (B251, B260): specialists first (a pickup, clearance or delivery
 * leg, at most 3 each), then the main freight or the all-in bundle (up to `perRequest`), never the same
 * supplier for two legs. The main freight or bundle needs two suppliers, another leg one.
 */
export function pickForLegs(
  plan: LegPlan,
  candidates: SupplierCandidate[],
  input: {
    mode: Mode;
    originCode: string | null;
    destinationCode: string;
    cargo: Record<string, unknown>;
    perRequest: number;
    laneName: string;
    /** A supplier with a contact set up for this leg (B271). */
    hasContactForLeg?: (supplierId: string, leg: PlannedLeg) => boolean;
    /** A supplier whose people all take other cargo or modes (B275): not picked for this leg. */
    declines?: (supplierId: string, leg: PlannedLeg) => boolean;
  },
): { suppliers: Array<RankedSupplier & { leg: LegKey }>; handToPerson: string | null } {
  const order = [...plan.legs].sort(
    (a, b) => Number(a.key === 'main' || a.key === 'bundle') - Number(b.key === 'main' || b.key === 'bundle'),
  );
  const chosen: Array<RankedSupplier & { leg: LegKey }> = [];
  for (const leg of order) {
    if (leg.source !== 'suppliers') continue;
    const freight = leg.key === 'main' || leg.key === 'bundle';
    const ground = leg.key === 'destination_delivery' || leg.key === 'origin';
    const services: ServiceTag[] =
      leg.key === 'bundle'
        ? servicesFor(input.cargo as { serviceScope?: unknown }, input.mode)
        : leg.key === 'destination_clearance'
          ? ['customs']
          : leg.key === 'destination_delivery'
            ? ['door_delivery']
            : [];
    const pool = candidates.filter(
      (c) =>
        leg.supplierTypes.includes(c.type) &&
        !chosen.some((x) => x.id === c.id) &&
        !(input.declines?.(c.id, leg) ?? false),
    );
    const ranked = rankSuppliers(
      pool,
      {
        // A pickup or delivery is trucking whatever the main mode: truckers fit it.
        mode: ground ? 'road' : input.mode,
        originCode: input.originCode,
        destinationCode: input.destinationCode,
        workCountry: leg.country,
        services,
      },
      freight ? input.perRequest : Math.min(3, input.perRequest),
      { lane: input.laneName },
      (c) => input.hasContactForLeg?.(c.id, leg) ?? false,
    );
    if (freight && ranked.handToPerson) return { suppliers: [], handToPerson: ranked.handToPerson };
    if (!freight && ranked.suppliers.length === 0)
      return {
        suppliers: [],
        handToPerson: `No supplier set up for ${LEG_LABEL[leg.key as Leg].toLowerCase()} in ${leg.country}`,
      };
    chosen.push(...ranked.suppliers.map((s) => ({ ...s, leg: leg.key })));
  }
  if (chosen.length === 0) return { suppliers: [], handToPerson: 'Every leg is priced from your own tariff' };
  return { suppliers: chosen, handToPerson: null };
}

/** What the supplier is asked to do on their leg, in plain words for the email. */
function legService(
  leg: LegKey,
  cargo: Record<string, unknown>,
  lane: { origin: string; destination: string },
  mode: string,
  portToPort: boolean,
  language: 'en' | 'ar' = 'en',
): string {
  if (language === 'ar') return legServiceAr(leg, cargo, lane, mode, portToPort);
  const at =
    typeof cargo.deliveryAddress === 'string' && cargo.deliveryAddress ? ` at ${cargo.deliveryAddress}` : '';
  const hub = mode === 'air' ? 'airport' : 'port';
  if (portToPort)
    return `${mode === 'air' ? 'Air' : 'Sea'} freight ${lane.origin} to ${lane.destination}, ${hub} to ${hub} (the rest is arranged separately)`;
  switch (leg) {
    case 'origin':
      return `Pickup from the shipper in ${lane.origin} and export customs, to the ${hub}`;
    case 'destination_clearance':
      return `Import customs clearance in ${lane.destination}`;
    case 'destination_delivery':
      return `Delivery from the ${hub} of ${lane.destination} to the consignee's door${at}, after ${mode === 'air' ? 'arrival' : 'discharge'}`;
    case 'bundle':
      return `All-in: ${serviceText(cargo)}`;
    default:
      return serviceText(cargo);
  }
}

function legServiceAr(
  leg: LegKey,
  cargo: Record<string, unknown>,
  lane: { origin: string; destination: string },
  mode: string,
  portToPort: boolean,
): string {
  const air = mode === 'air';
  const at =
    typeof cargo.deliveryAddress === 'string' && cargo.deliveryAddress ? ` في ${cargo.deliveryAddress}` : '';
  const service =
    scopeText(cargo) === 'port to door' ? 'التخليص الجمركي والتوصيل إلى الباب' : 'الشحن والمناولة في الوجهة';
  if (portToPort)
    return `${air ? 'شحن جوي' : 'شحن بحري'} من ${lane.origin} إلى ${lane.destination}، من ${air ? 'مطار إلى مطار' : 'ميناء إلى ميناء'} (باقي المراحل تُرتَّب بشكل منفصل)`;
  switch (leg) {
    case 'origin':
      return `الاستلام من الشاحن في ${lane.origin} والتخليص الجمركي للتصدير، حتى ${air ? 'المطار' : 'الميناء'}`;
    case 'destination_clearance':
      return `التخليص الجمركي للاستيراد في ${lane.destination}`;
    case 'destination_delivery':
      return `التوصيل من ${air ? 'مطار' : 'ميناء'} ${lane.destination} إلى باب المرسل إليه${at}، بعد ${air ? 'الوصول' : 'التفريغ'}`;
    case 'bundle':
      return `شامل: ${service}`;
    default:
      return service;
  }
}

/**
 * A person changes the leg plan before the requests go out (B260): which legs, own tariff or suppliers,
 * all-in from an agent or not. The waiting batch is withdrawn and drafted again from the new plan; a batch
 * already approved or sent is not changed.
 */
export async function replanRates(
  deps: ProcurementDeps,
  input: { quoteId: string; choice: LegPlanChoice; by: string },
): Promise<RequestRatesOutcome | { kind: 'refused'; reason: string }> {
  const { scope, now } = deps;
  const open = await rateRequestsRepo.requestForQuote(scope, input.quoteId);
  if (!open || open.status !== 'drafted') return { kind: 'refused', reason: 'The requests already went out' };
  // Approved and waiting to run (queued, or held by a sending limit): it goes out as approved.
  if (
    await approvalsRepo.decidedForSubject(scope, {
      subjectType: 'rate_request',
      subjectId: open.id,
      kind: 'send_rate_requests',
    })
  )
    return { kind: 'refused', reason: 'The batch was approved and is going out' };
  const pending = await approvalsRepo.pendingForSubject(scope, {
    subjectType: 'rate_request',
    subjectId: open.id,
    kind: 'send_rate_requests',
  });
  if (
    pending &&
    !(await approvalsRepo.cancelApproval(scope, pending.id, `${input.by} changed the leg plan`, now))
  )
    return { kind: 'refused', reason: 'The batch was decided meanwhile' };
  await rateRequestsRepo.updateRequest(scope, open.id, { status: 'closed', now });
  await writeAudit(scope, {
    action: 'rate_request.replanned',
    summary: `${input.by} changed the leg plan of ${open.ref}`,
    subjectType: 'quote',
    subjectId: input.quoteId,
    details: { choice: input.choice, previous: open.ref },
  });
  // Withdrawing the batch handed the quote to a person; the new plan asks suppliers again.
  await quotesRepo.setQuoteStatus(scope, input.quoteId, {
    status: 'needs_rates',
    handedToPersonReason: null,
    now,
  });
  const why = typeof open.lane.why === 'string' ? open.lane.why : null;
  return requestRates(deps, { quoteId: input.quoteId, why, plan: input.choice });
}
