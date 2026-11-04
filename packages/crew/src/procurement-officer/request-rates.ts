import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type AiRuntime } from '@marsa/ai';
import {
  addBusinessHours,
  rankSuppliers,
  rateRequestFacts,
  servicesFor,
  SUPPLIER_TYPE_LABEL,
  supplierTypeOf,
  type RequestCargo,
  type SupplierCandidate,
} from '@marsa/core/freight';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import {
  approvalsRepo,
  quotesRepo,
  rateRequestsRepo,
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

/** "14:00 Dubai time today", "10:00 Dubai time tomorrow", "09:00 Dubai time Monday". */
export function deadlineText(deadline: Date, now: Date, timeZone: string, city = 'Dubai'): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(deadline);
  const day = localDateString(deadline, timeZone);
  const today = localDateString(now, timeZone);
  const tomorrow = localDateString(new Date(now.getTime() + 86_400_000), timeZone);
  const when =
    day === today
      ? 'today'
      : day === tomorrow
        ? 'tomorrow'
        : new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone }).format(deadline);
  return `${time} ${city} time ${when}`;
}

export async function requestRates(
  deps: ProcurementDeps,
  input: { quoteId: string; why?: string | null },
): Promise<RequestRatesOutcome> {
  const { scope, rules, now } = deps;
  const quote = await quotesRepo.getQuoteDetail(scope, input.quoteId);
  if (!quote || !quote.destinationCode || !quote.mode) return { kind: 'not_found', rateRequestId: null };
  const open = await rateRequestsRepo.requestForQuote(scope, quote.id);
  if (open && open.status !== 'closed') {
    // A draft whose approval never came to be (a failed run) is drafted again; one in play is not.
    const stale = open.status === 'drafted' && !(await rateRequestsRepo.hasLiveApproval(scope, open.id));
    if (!stale) return { kind: 'already_requested', rateRequestId: open.id };
    await rateRequestsRepo.updateRequest(scope, open.id, { status: 'closed', now });
  }

  // The suppliers (B251): the partner list and every carrier or supplier that has sent a price, ranked
  // for this lane. An agent's work is at the destination for an export, at the origin for an import.
  const country = (
    quote.direction === 'import' && quote.originCode ? quote.originCode : quote.destinationCode
  ).slice(0, 2);
  const laneName = `${quote.originName ?? quote.originCode ?? ''} → ${quote.destinationName ?? quote.destinationCode}`;
  const candidates = (await rateRequestsRepo.supplierCandidates(scope)).filter((c) => c.emails.length > 0);
  const picked = rankSuppliers(
    candidates.map((c) => toCandidate(c)),
    {
      mode: quote.mode,
      originCode: quote.originCode,
      destinationCode: quote.destinationCode,
      workCountry: country,
      services: servicesFor((quote.cargo ?? {}) as { serviceScope?: unknown }, quote.mode),
    },
    rules.procurement.partnersPerRequest,
    { lane: laneName },
  );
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
    origin: quote.originName ?? quote.originCode ?? '',
    destination: quote.destinationName ?? quote.destinationCode,
    ...(input.why ? { why: input.why } : {}),
  };
  const request = await rateRequestsRepo.createRateRequest(scope, {
    quoteId: quote.id,
    lane,
    cargo,
    deadlineAt: deadline,
    partnerIds: picked.suppliers.map((p) => p.id),
    reasons: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.reason])),
    now,
  });
  const ctx = await draftContext(deps, { quote, lane, cargo, ref: request.ref, deadline });
  const requests = [];
  let firstAiCall: string | null = null;
  for (const supplier of picked.suppliers) {
    const info = candidates.find((c) => c.id === supplier.id)!;
    const drafted = await draftOne(deps, ctx, info, quote.id);
    firstAiCall ??= drafted.aiCallId;
    requests.push(drafted.request);
  }
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'procurement_officer',
      kind: 'send_rate_requests',
      title: `Ask ${requests.length} suppliers for rates: ${lane.origin} → ${lane.destination}`,
      summary: `${quote.number} · reply by ${ctx.deadlineWords}`,
      payload: { rateRequestId: request.id, requests },
      evidence: {
        ref: request.ref,
        partners: picked.suppliers.map((p) => p.name),
        reasons: Object.fromEntries(picked.suppliers.map((p) => [p.id, p.reason])),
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
        { label: `${requests.length} rate requests drafted · reply by ${ctx.deadlineWords}`, stage: 'draft' },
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

interface DraftContext {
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
    quote: { mode: string | null };
    lane: { origin: string; destination: string };
    cargo: Record<string, unknown>;
    ref: string;
    deadline: Date;
  },
): Promise<DraftContext> {
  const tenant = await tenantsRepo.getTenant(deps.scope);
  const { cargo } = input;
  const mode = input.quote.mode ?? 'sea_fcl';
  const { facts, ask } = rateRequestFacts(requestCargoOf(cargo, mode));
  return {
    lane: { ...input.lane, mode },
    cargoText: cargoSummary(cargo),
    scope: scopeText(cargo),
    service: serviceText(cargo),
    facts,
    ask,
    deadlineWords: deadlineText(input.deadline, deps.now, deps.timeZone),
    tag: `[${input.ref}]`,
    signature: await procurementSignature(deps.scope, deps.rules, tenant.name),
  };
}

/** The cargo as stored on the quote, as a rate request states it. */
export function requestCargoOf(cargo: Record<string, unknown>, mode: string): RequestCargo {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const dg = (cargo.dg ?? null) as { unNumber?: string | null; dgClass?: string | null; packingGroup?: string | null } | null;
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
    containers: Array.isArray(cargo.containers) ? (cargo.containers as Array<{ type: string; count: number }>) : [],
    dg: hazardous
      ? {
          unNumber: dg?.unNumber ?? str(cargo.unNumber),
          dgClass: dg?.dgClass ?? null,
          packingGroup: dg?.packingGroup ?? null,
        }
      : null,
    temperatureControlled: cargo.temperatureControlled === true,
    readyDay:
      cargo.readyDateStated === false || typeof cargo.readyDate !== 'string' ? null : readyDayText(cargo.readyDate),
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
): Promise<{
  request: { partnerOrganizationId: string; message: Record<string, unknown> };
  aiCallId: string | null;
}> {
  const { scope } = deps;
  const language = draftLanguage(deps.rules, info.preferredLanguage);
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
        contactName: null,
        language,
        type: SUPPLIER_TYPE_LABEL[supplierTypeOf(info.tags, info.kind)],
      },
      lane: { origin: ctx.lane.origin, destination: ctx.lane.destination, scope: ctx.scope, mode: ctx.lane.mode },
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
    // The deadline is clock time and the reference a counter, so a person's "Get fresh rates" can never
    // match an offline recording: the written request below goes out instead.
    fallbackWhenNotRecorded: true,
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  const subject = drafted.ok
    ? drafted.data.subject
    : `${ctx.tag} Rate request: ${ctx.lane.origin} to ${ctx.lane.destination}`;
  const body = drafted.ok ? drafted.data.body : writtenRequest(info.name, ctx);
  return {
    aiCallId: drafted.ok ? drafted.aiCallId : null,
    request: {
      partnerOrganizationId: info.id,
      message: {
        channel: 'email' as const,
        fromMailboxId: null,
        to: [{ email: info.emails[0]!, name: info.name, contactId: null }],
        subject: subject.includes(ctx.tag) ? subject : `${ctx.tag} ${subject}`,
        body,
        language,
      },
    },
  };
}

/** The request in code's words when the AI is not available (offline, or its draft failed the checks). */
export function writtenRequest(name: string, ctx: Pick<DraftContext, 'lane' | 'facts' | 'ask' | 'deadlineWords' | 'signature'>): string {
  return [
    `Dear ${name} team,`,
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
  if (!approval || approval.kind !== 'send_rate_requests' || approval.status !== 'pending' || !approval.subjectId)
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
  const ctx = await draftContext(deps, {
    quote,
    lane,
    cargo: request.cargo,
    ref: request.ref,
    deadline: request.deadlineAt ?? now,
  });
  const drafted = await draftOne(deps, ctx, info, quote.id);
  const added = await rateRequestsRepo.addToPendingBatch(scope, {
    approvalId: approval.id,
    rateRequestId: request.id,
    partnerId: info.id,
    reason: 'Added by a person',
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
