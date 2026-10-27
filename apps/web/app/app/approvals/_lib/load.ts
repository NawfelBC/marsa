import 'server-only';
import { outboundMessages, parsePayload, type MessageDraft } from '@marsa/core/approval-kinds';
import { canDecide } from '@marsa/core/approvals';
import { signAs } from '@marsa/core/drafts';
import { CREW } from '@marsa/core/crew';
import type { ClientRole, Department } from '@marsa/core/enums';
import {
  approvalContextRepo,
  approvalsRepo,
  forwardingRepo,
  messagesRepo,
  quotesRepo,
  tenantsRepo,
  usersRepo,
  type approvalsRepo as ApprovalsRepo,
} from '@marsa/db';
import { shellData } from '../../_shell/data';

// The approval queue and one approval's detail (02 §2.5), loaded on the server for both layouts.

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
  const position = queue.visible.findIndex((a) => a.id === id);
  return {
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
