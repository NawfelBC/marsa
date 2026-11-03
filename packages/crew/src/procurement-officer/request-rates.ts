import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type AiRuntime } from '@marsa/ai';
import { addBusinessHours, selectPartners, servicesFor } from '@marsa/core/freight';
import type { Rules } from '@marsa/core/rules';
import { localDateString } from '@marsa/core/time';
import { quotesRepo, rateRequestsRepo, tenantsRepo, usersRepo, writeAudit, type TenantDb } from '@marsa/db';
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
  input: { quoteId: string },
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

  // The partners are where the work is: at the destination for an export, at the origin for an import.
  const country = (
    quote.direction === 'import' && quote.originCode ? quote.originCode : quote.destinationCode
  ).slice(0, 2);
  const candidates = await rateRequestsRepo.partnerCandidates(scope);
  const picked = selectPartners(
    candidates
      .filter((c) => c.emails.length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        country: c.country,
        tags: c.tags,
        responseRate: c.responseRate,
        medianReplyHours: null,
        winShare: null,
        preferred: c.tags.includes('preferred'),
      })),
    country,
    rules.procurement.partnersPerRequest,
    servicesFor((quote.cargo ?? {}) as { serviceScope?: unknown }, quote.mode),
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
  const cargoText = cargoSummary(cargo);
  const lane = {
    mode: quote.mode,
    originCode: quote.originCode,
    destinationCode: quote.destinationCode,
    origin: quote.originName ?? quote.originCode ?? '',
    destination: quote.destinationName ?? quote.destinationCode,
  };
  const request = await rateRequestsRepo.createRateRequest(scope, {
    quoteId: quote.id,
    lane,
    cargo,
    deadlineAt: deadline,
    partnerIds: picked.partners.map((p) => p.id),
    now,
  });
  const tenant = await tenantsRepo.getTenant(scope);
  const signature = await procurementSignature(scope, rules, tenant.name);
  const deadlineWords = deadlineText(deadline, now, deps.timeZone);
  const tag = `[${request.ref}]`;
  const requests = [];
  let firstAiCall: string | null = null;
  for (const partner of picked.partners) {
    const info = candidates.find((c) => c.id === partner.id)!;
    const language = draftLanguage(rules, info.preferredLanguage);
    const drafted = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: 'procurement_officer',
        anchor: deps.anchor ?? null,
      },
      promptKey: 'rates.draft_request',
      input: {
        partner: { name: partner.name, contactName: null, language },
        lane: { origin: lane.origin, destination: lane.destination, scope: scopeText(cargo) },
        cargo: cargoText,
        service: serviceText(cargo),
        deadline: deadlineWords,
        requestRef: tag,
        signature,
      },
      subject: { type: 'quote', id: quote.id },
      memoryScope: { organizationId: partner.id },
      // The deadline is clock time and the reference a counter, so a person's "Ask partners for fresh
      // rates" can never match an offline recording: the written request below goes out instead.
      fallbackWhenNotRecorded: true,
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    firstAiCall ??= drafted.ok ? drafted.aiCallId : null;
    const subject = drafted.ok
      ? drafted.data.subject
      : `${tag} Rate request: ${lane.origin} to ${lane.destination}`;
    const body = drafted.ok
      ? drafted.data.body
      : [
          `Dear ${partner.name} team,`,
          '',
          `Please quote ${lane.origin} to ${lane.destination}: ${cargoText}.`,
          `Service: ${serviceText(cargo)}.`,
          `Please reply by ${deadlineWords} with an all-in price or a breakdown, the currency, the validity and the transit time.`,
          '',
          signature,
        ].join('\n');
    requests.push({
      partnerOrganizationId: partner.id,
      message: {
        channel: 'email' as const,
        fromMailboxId: null,
        to: [{ email: info.emails[0]!, name: partner.name, contactId: null }],
        subject: subject.includes(tag) ? subject : `${tag} ${subject}`,
        body,
        language,
      },
    });
  }
  const result = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'procurement_officer',
      kind: 'send_rate_requests',
      title: `Ask ${requests.length} partners for rates: ${lane.origin} → ${lane.destination}`,
      summary: `${quote.number} · reply by ${deadlineWords}`,
      payload: { rateRequestId: request.id, requests },
      evidence: {
        ref: request.ref,
        partners: picked.partners.map((p) => p.name),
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
        { label: `No rate on file for ${lane.origin} → ${lane.destination}`, stage: 'rule' },
        {
          label: `${requests.length} partners picked · ${picked.partners.map((p) => p.name).join(', ')}`,
          stage: 'rule',
        },
        { label: `${requests.length} rate requests drafted · reply by ${deadlineWords}`, stage: 'draft' },
      ],
      summary: 'Waiting for your approval to send',
      approvalId: result.id,
    },
    deps.log,
  );
  await writeAudit(scope, {
    action: 'rate_request.drafted',
    summary: `Procurement Officer requested ${requests.length} partner rates (${lane.destination})`,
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
