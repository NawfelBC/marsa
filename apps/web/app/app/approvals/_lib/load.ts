import 'server-only';
import { displayOrganizationName } from '@marsa/core/names';
import { legPlanText, type ContactRouting } from '@marsa/core/freight';
import { canRecordQuoteOutcome } from '@marsa/core/roles';
import { planOf } from '@marsa/crew';
import { legRows, ownTariffWords } from '../../quotes/_lib/legs';
import { outboundMessages, parsePayload, type MessageDraft } from '@marsa/core/approval-kinds';
import { canDecide } from '@marsa/core/approvals';
import { signAs } from '@marsa/core/drafts';
import { CREW } from '@marsa/core/crew';
import type { ClientRole, Department, Mode, RateUnit } from '@marsa/core/enums';
import {
  approvalContextRepo,
  approvalsRepo,
  forwardingRepo,
  liveRepo,
  messagesRepo,
  pricingRepo,
  quotesRepo,
  rateRequestsRepo,
  tenantsRepo,
  usersRepo,
  type approvalsRepo as ApprovalsRepo,
  type TenantDb,
} from '@marsa/db';
import { quoteTraces, type QuoteTraceInput } from '@marsa/core/evidence-trace';
import { formatMoney } from '@marsa/core/format';
import { UNIT_TEXT, type QuoteOption } from '@marsa/core/freight';
import { elapsedSeconds } from '@marsa/core/live';
import { shellData } from '../../_shell/data';

// The approval queue and one approval's detail (02 §2.5), loaded on the server for both layouts.

const PER_UNIT_NOT_WEIGHT = new Set<RateUnit>(['per_shipment', 'per_20', 'per_40', 'per_40hc']);

export const DEPARTMENTS = [
  { key: 'all', label: 'All' },
  { key: 'sales', label: 'Sales' },
  { key: 'operations', label: 'Operations' },
  { key: 'finance', label: 'Finance' },
  // The Customer Service Officer's drafts (02 §3.9 step 5); the tab shows only while there are some.
  { key: 'whatsapp', label: 'WhatsApp replies' },
  // What policies sent in the last 30 days (02 §2.5.3); the tab shows once the operator allows policies.
  { key: 'policy', label: 'Done by policy' },
] as const;
export type DeptFilter = (typeof DEPARTMENTS)[number]['key'];

const ROLE_WORD: Record<ClientRole, string> = { staff: 'staff', manager: 'a manager', owner: 'the owner' };

export interface QueueItem extends ApprovalsRepo.PendingApproval {
  decidable: boolean;
  /** "Needs a manager" when the user cannot decide it. */
  needs: string | null;
}

const isWhatsAppReply = (a: { kind: string; crewRoleKey: string }) =>
  a.kind === 'send_whatsapp' && a.crewRoleKey === 'customer_service_officer';

/**
 * The filters shown: the departments always, "WhatsApp replies" while any wait, "Done by policy" while
 * policies are allowed or have sent something (either also when it is chosen).
 */
export const shownFilters = (queue: {
  counts: Record<DeptFilter, number>;
  dept: DeptFilter;
  policiesAllowed: boolean;
}) =>
  DEPARTMENTS.filter(
    (d) =>
      (d.key !== 'whatsapp' || queue.counts.whatsapp > 0 || queue.dept === 'whatsapp') &&
      (d.key !== 'policy' || queue.policiesAllowed || queue.counts.policy > 0 || queue.dept === 'policy'),
  );

const HISTORY_DAYS = 30;

export async function loadQueue(deptParam: string | undefined) {
  const { user, scope, tenant, rules, now } = await shellData();
  const [all, byPolicy] = await Promise.all([
    approvalsRepo.pendingQueue(scope),
    approvalsRepo.policyHistory(scope, new Date(now.getTime() - HISTORY_DAYS * 86_400_000)),
  ]);
  const items: QueueItem[] = all.map((a) => {
    const check = canDecide(
      user,
      { kind: a.kind, amountMinor: a.amountMinor, belowMarginFloor: a.payload.belowMarginFloor === true },
      rules,
    );
    return {
      ...a,
      decidable: check.allowed,
      needs: check.allowed
        ? null
        : check.needs === 'operator_confirmation'
          ? 'Needs a client user'
          : `Needs ${ROLE_WORD[check.needs]}`,
    };
  });
  const counts: Record<DeptFilter, number> = {
    all: items.length,
    sales: 0,
    operations: 0,
    finance: 0,
    whatsapp: items.filter(isWhatsAppReply).length,
    policy: byPolicy.length,
  };
  for (const a of items)
    if (a.assignedDepartment && a.assignedDepartment in counts) counts[a.assignedDepartment as DeptFilter]++;
  // Staff see their own department first (02 §2.5.1); everyone else sees all.
  const own: DeptFilter =
    user.role === 'staff' && user.department && user.department !== 'management'
      ? (user.department as DeptFilter)
      : 'all';
  const dept: DeptFilter = DEPARTMENTS.some((d) => d.key === deptParam) ? (deptParam as DeptFilter) : own;
  // Decided by policy, so nobody's to decide again.
  const history: QueueItem[] = byPolicy.map((a) => ({ ...a, decidable: false, needs: null }));
  const visible =
    dept === 'all'
      ? items
      : dept === 'whatsapp'
        ? items.filter(isWhatsAppReply)
        : dept === 'policy'
          ? history
          : items.filter((a) => a.assignedDepartment === (dept as Department));
  return {
    user,
    scope,
    tenant,
    rules,
    now,
    items,
    visible,
    counts,
    dept,
    policiesAllowed: rules.approvals.policies.allowPolicyApprovals,
    decidableCount: items.filter((a) => a.decidable).length,
  };
}

export type Queue = Awaited<ReturnType<typeof loadQueue>>;

export const queueHref = (dept: DeptFilter, id?: string) => {
  const path = id ? `/app/approvals/${id}` : '/app/approvals';
  return dept === 'all' ? path : `${path}?dept=${dept}`;
};

/** Everything the detail of one approval shows, by kind. */
export async function loadDetail(queue: Queue, id: string) {
  const { scope, user, rules, now, tenant } = queue;
  const approval = await approvalsRepo.getApproval(scope, id);
  if (!approval) return null;
  const parsed = parsePayload(approval.kind, approval.payload);
  const payload = parsed.ok ? (parsed.payload as Record<string, unknown>) : null;
  const messages: MessageDraft[] = payload ? outboundMessages(approval.kind, payload) : [];
  const message = messages[0] ?? null;
  const check = canDecide(
    user,
    {
      kind: approval.kind,
      amountMinor: approval.amountMinor,
      belowMarginFloor: approval.payload.belowMarginFloor === true,
    },
    rules,
  );
  const crew = await tenantsRepo.crewMode(scope, approval.crewRoleKey);
  const fromAddress =
    message?.channel === 'email' ? await messagesRepo.mailboxAddress(scope, message.fromMailboxId) : null;

  const quoteId = typeof payload?.quoteId === 'string' ? payload.quoteId : null;
  const quote = quoteId ? await quotesRepo.getQuoteDetail(scope, quoteId) : null;
  const quoteChecks = quoteId ? await quotesRepo.checksFor(scope, 'quote', quoteId) : [];
  const customer =
    approval.kind === 'send_quote' && quote?.customerId
      ? await quotesRepo.customerQuoteStats(scope, quote.customerId, { now, timeZone: tenant.timezone })
      : null;
  // Where every number came from (FEATURES-WOW §8): built from the evidence stored with the quote.
  const trace =
    approval.kind === 'send_quote' && quote ? await quoteTrace(scope, quote, quoteChecks, customer) : null;
  const recorded = await liveRepo.traceFor(scope, { approvalId: approval.id });
  const replay = recorded?.task ?? null;
  // "When you approve" says a follow-up comes only when the Sales Coordinator is there to draft it.
  const salesMode =
    approval.kind === 'send_quote' ? await tenantsRepo.crewMode(scope, 'sales_coordinator') : null;
  const invoices = Array.isArray(payload?.invoiceIds)
    ? await approvalContextRepo.supplierInvoicesByIds(scope, payload.invoiceIds as string[])
    : [];
  const invoiceChecks = invoices.length
    ? (await Promise.all(invoices.map((i) => quotesRepo.checksFor(scope, 'supplier_invoice', i.id)))).flat()
    : [];
  const requirement =
    typeof payload?.requirementId === 'string'
      ? await approvalContextRepo.requirementById(scope, payload.requirementId)
      : null;
  const mismatchChecks = Array.isArray(payload?.checkIds)
    ? await approvalContextRepo.checksByIds(scope, payload.checkIds as string[])
    : [];
  const shipment = approval.shipmentId
    ? ((await approvalContextRepo.shipmentRefs(scope, [approval.shipmentId]))[0] ?? null)
    : null;
  const linkMessage =
    approval.kind === 'link_message' && typeof payload?.messageId === 'string'
      ? await approvalContextRepo.messageForLinking(scope, payload.messageId)
      : null;
  const candidates =
    approval.kind === 'link_message' && Array.isArray(payload?.candidateShipmentIds)
      ? await approvalContextRepo.shipmentRefs(scope, payload.candidateShipmentIds as string[])
      : [];
  const customerReply =
    approval.status === 'pending' && approval.organizationId
      ? await approvalContextRepo.customerMessageSince(scope, approval.organizationId, approval.createdAt)
      : null;
  const failedChecks =
    approval.status === 'pending' || approval.status === 'failed'
      ? await approvalsRepo.failedChecksOf(scope, approval)
      : [];
  // A batch of rate requests (M15): each supplier with why it was picked, and who else could be added.
  const rateBatch =
    approval.kind === 'send_rate_requests' && payload && Array.isArray(payload.requests)
      ? await rateBatchOf(scope, approval, payload, { rules, tenant, user })
      : null;
  const position = queue.visible.findIndex((a) => a.id === id);
  return {
    rateBatch,
    failedChecks,
    approval,
    payload,
    payloadValid: parsed.ok,
    message,
    // B102: the email a person sends by hand (an approval may also hold a WhatsApp part).
    handSendMessage: messages.find((m) => m.channel === 'email') ?? null,
    fromAddress,
    crewTitle: CREW[approval.crewRoleKey].title,
    crewAssists: CREW[approval.crewRoleKey].assists,
    crewMode: crew,
    // B102: emails of a tenant on forwarding are sent by a person from their own mailbox.
    handSend: approvalsRepo.handSendOf(approval.executionResult),
    forwardingOnly: message?.channel === 'email' ? await forwardingRepo.isForwardingOnly(scope) : false,
    decidable: check.allowed,
    blockedReason: check.allowed ? null : check.reason,
    quote,
    quoteChecks,
    customer,
    trace,
    /** Seconds the crew took, when the draft has a recorded trace (the "Replay · 41 s" button). */
    replaySeconds: replay?.finishedAt ? elapsedSeconds(replay.startedAt, replay.finishedAt) : null,
    /** The steps the crew recorded ("How this draft was made"). */
    replaySteps: recorded?.task.finishedAt
      ? recorded.steps.map((st) => ({ label: st.label, at: st.at }))
      : [],
    followUpDays: salesMode && salesMode !== 'off' ? rules.sales.followUpAfterBusinessDays : null,
    invoices,
    invoiceChecks,
    requirement,
    mismatchChecks,
    shipment,
    linkMessage,
    candidates,
    customerReply,
    signedByApprover:
      rules.general.signatureByUser &&
      message !== null &&
      signAs(message.body, {
        signers: (await usersRepo.listUsers(scope)).map((u) => u.name),
        approver: user.name,
        company: tenant.name,
      }) !== message.body,
    position,
    prev: position > 0 ? queue.visible[position - 1]! : null,
    next: position >= 0 && position < queue.visible.length - 1 ? queue.visible[position + 1]! : null,
  };
}

export type Detail = NonNullable<Awaited<ReturnType<typeof loadDetail>>>;

export async function quoteTrace(
  scope: TenantDb,
  quote: NonNullable<Awaited<ReturnType<typeof quotesRepo.getQuoteDetail>>>,
  checks: Awaited<ReturnType<typeof quotesRepo.checksFor>>,
  customer: Awaited<ReturnType<typeof quotesRepo.customerQuoteStats>> | null,
) {
  const options = (quote.options as unknown as QuoteOption[]) ?? [];
  const rateIds = [...new Set(options.flatMap((o) => o.rateRefs ?? []))];
  const rateRows = await pricingRepo.ratesByIds(scope, rateIds);
  const chargeCheck = checks.find((c) => c.field === 'chargeable_weight' || /chargeable/i.test(c.message));
  const marginCheck = checks.find((c) => c.kind === 'margin_floor');
  const floor = marginCheck ? /(\d+(?:\.\d+)?)% floor/.exec(marginCheck.message)?.[1] : undefined;
  const recommended = options.find((o) => o.recommended) ?? options[0];
  return quoteTraces({
    currency: quote.currency,
    request: quote.request ? { fromName: quote.request.fromName, bodyText: quote.request.bodyText } : null,
    evidence: quote.extractedEvidence as QuoteTraceInput['evidence'],
    // B282: a price per truck or per container does not depend on the weight: no chargeable weight shown.
    chargeable:
      quote.chargeableWeightKg !== null &&
      chargeCheck &&
      !(rateRows.length > 0 && rateRows.every((r) => PER_UNIT_NOT_WEIGHT.has(r.unit as RateUnit)))
        ? { kg: Number(quote.chargeableWeightKg), working: chargeCheck.message.split(' = ')[0]! }
        : null,
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      routing: o.routing,
      transitDays: o.transitDays,
      totalMinor: o.totalMinor,
      markupPercent: o.markupPercent,
      rateRefs: o.rateRefs ?? [],
      lines: o.lines.map((l) => ({ code: l.code, label: l.label, costMinor: l.costMinor })),
    })),
    rates: rateRows.map((r) => {
      const first = (r.breaks as Array<{ minQty: number; priceMinor: number }>)[0];
      return {
        id: r.id,
        // The truck type or service when the sheet named one ("40ft flatbed"), else the routing.
        lane: `${r.originCode.slice(2)} → ${r.destinationCode.slice(2)} · ${r.routing ?? (r.service && r.service !== 'direct' ? r.service : 'direct')}`,
        price: first
          ? `${formatMoney(first.priceMinor, r.currency, { decimals: 'always' })} / ${UNIT_TEXT[r.unit as RateUnit] ?? r.unit}`
          : '—',
        validTo: r.validTo,
        sheet: r.sheetName,
      };
    }),
    validUntil: quote.validUntil,
    margin: marginCheck
      ? { label: marginCheck.message, floorPercent: floor !== undefined ? Number(floor) : null }
      : null,
    localCharges: (recommended?.lines ?? [])
      .filter((l) => l.code !== 'FREIGHT' && !/freight|surcharge/i.test(l.label))
      .map((l) => ({ code: l.code, name: l.label, amount: formatMoney(l.costMinor, quote.currency) })),
    customer:
      customer && quote.customerName
        ? {
            name: quote.customerName,
            quotesThisYear: customer.quotesThisYear,
            won: customer.won,
            wonPercent: customer.wonPercent,
            usuallyPicks: customer.usuallyPicks,
          }
        : null,
  });
}

/** "Rashid Al Marri" and the routing's reason and flag, for one supplier in a batch (B271). */
function contactLine(raw: unknown): { who: string; reason: string; flag: string | null } | null {
  const r = raw as ContactRouting | null;
  if (!r || !Array.isArray(r.picks) || r.picks.length === 0) return null;
  return {
    who: r.picks.map((p) => p.name).join(' and '),
    reason: r.picks[0]!.reason,
    flag: r.kind === 'fallback' ? 'Fallback' : null,
  };
}

async function rateBatchOf(
  scope: Queue['scope'],
  approval: { evidence: Record<string, unknown>; subjectId: string | null; status: string },
  payload: Record<string, unknown>,
  ctx: { rules: Queue['rules']; tenant: Queue['tenant']; user: Queue['user'] },
) {
  const reasons = (approval.evidence.reasons ?? {}) as Record<string, string>;
  const legOf = (approval.evidence.legOf ?? {}) as Record<string, string>;
  const request = approval.subjectId
    ? await rateRequestsRepo.requestByIdWithQuote(scope, approval.subjectId)
    : null;
  const plan = planOf(request?.legs ?? null);
  const mode = String(request?.lane.mode ?? 'sea_fcl') as Mode;
  const requests = payload.requests as Array<{
    partnerOrganizationId: string;
    message: { to?: Array<{ email: string; name: string | null }>; subject?: string; body?: string };
  }>;
  const candidates = await rateRequestsRepo.supplierCandidates(scope);
  const nameOf = (id: string) => candidates.find((c) => c.id === id)?.name ?? 'Supplier';
  // Who at each supplier gets it and why (B271), as it stands now (a person may have changed it).
  const recipients = request
    ? ((await rateRequestsRepo.requestByRef(scope, request.ref))?.recipients ?? [])
    : [];
  const legLabelOf = (leg: string) =>
    plan.legs.length > 1
      ? (legRows(plan, mode, ctx.tenant.country, []).find((x) => x.key === leg)?.label ?? null)
      : null;
  return {
    plan: {
      planText: legPlanText(plan, mode, ctx.tenant.country),
      rows: legRows(
        plan,
        mode,
        ctx.tenant.country,
        requests.map((r) => ({
          leg: legOf[r.partnerOrganizationId] ?? 'main',
          name: displayOrganizationName(nameOf(r.partnerOrganizationId)),
        })),
      ),
      edit:
        approval.status === 'pending' && request?.quoteId && canRecordQuoteOutcome(ctx.user)
          ? {
              quoteId: request.quoteId,
              plan,
              ownTariff: ownTariffWords(ctx.rules.procurement.ownTariff, mode),
              actingAs: ctx.user.operator ? ctx.user.name : null,
            }
          : null,
    },
    suppliers: requests.map((r) => ({
      partnerId: r.partnerOrganizationId,
      name: displayOrganizationName(nameOf(r.partnerOrganizationId)),
      legLabel:
        plan.legs.length > 1
          ? (legRows(plan, mode, ctx.tenant.country, []).find(
              (x) => x.key === (legOf[r.partnerOrganizationId] ?? 'main'),
            )?.label ?? null)
          : null,
      reason: reasons[r.partnerOrganizationId] ?? null,
      to: (r.message.to ?? []).map((x) => x.email).join(', '),
      contact: contactLine(recipients.find((x) => x.partnerId === r.partnerOrganizationId)?.routing ?? null),
      subject: r.message.subject ?? '',
      body: r.message.body ?? '',
    })),
    needsPick: recipients
      .filter((x) => x.status === 'needs_pick')
      .map((x) => ({ name: displayOrganizationName(x.name), legLabel: legLabelOf(x.leg) })),
    addable: candidates
      // Not a supplier already on the request: one waiting for a contact is picked on the quote (B271).
      .filter(
        (c) =>
          c.emails.length > 0 &&
          !requests.some((r) => r.partnerOrganizationId === c.id) &&
          !recipients.some((r) => r.partnerId === c.id),
      )
      .map((c) => ({ id: c.id, name: displayOrganizationName(c.name) })),
  };
}
