import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type AiRuntime } from '@marsa/ai';
import {
  chaseSubject,
  missingDocumentsFlag,
  neededBy,
  planChases,
  responsibleParty,
  type ChaseCandidate,
  type ChaseClock,
  type ChaseRequirement,
  type ChaseShipment,
} from '@marsa/core/chases';
import type { DocType } from '@marsa/core/enums';
import { longDate } from '@marsa/core/metrics';
import { policyOn, type Rules } from '@marsa/core/rules';
import { formatContainerNumber } from '@marsa/core/shipments';
import { localDateString, zonedTime } from '@marsa/core/time';
import { chasesRepo, tenantsRepo, usersRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { crewTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Shipment Controller (02 §3.3): which documents each active shipment still needs, and a chase to the
// right party in time. Code decides who, when and how often (@marsa/core/chases); the AI only words the
// message; every chase waits for approval, unless the operator unlocked the routine-chase policy and this
// is a first chase to a person on file (02 §2.5.3). After three chases, or with no one to ask, a person
// takes over.

export interface ControllerDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
  /** Queues the executor for a chase a policy approved (see proposeApproval). */
  execute?: (approvalId: string) => Promise<void>;
}

export interface ScanOutcome {
  drafted: string[];
  escalated: string[];
  heldBack: number;
}

const shipmentOf = (row: {
  shipmentId: string;
  shipment: { direction: ChaseShipment['direction']; etd: Date | null; eta: Date | null; stage: string };
}): ChaseShipment => ({
  id: row.shipmentId,
  direction: row.shipment.direction,
  etd: row.shipment.etd,
  eta: row.shipment.eta,
  cancelled: row.shipment.stage === 'cancelled',
  delivered: row.shipment.stage === 'delivered' || row.shipment.stage === 'closed',
});

const SHIPPER_DOCS = new Set<DocType>(['commercial_invoice', 'packing_list', 'certificate_of_origin']);

/** Why the document is needed, in the words of the chase (code's facts, not the AI's). */
function reasonFor(docType: DocType, direction: string): string | null {
  if (!SHIPPER_DOCS.has(docType)) {
    return docType === 'delivery_order' ? 'to collect the cargo' : null;
  }
  return direction === 'import' ? 'to clear customs' : 'for the export declaration';
}

/** "Thursday 29 October": the day in the tenant's time zone, as the chase writes it. */
const dayText = (d: Date, timeZone: string) => longDate(d, timeZone).replace(',', '');

export async function scanRequirements(
  deps: ControllerDeps,
  input: { timeZone: string; shipmentId?: string },
): Promise<ScanOutcome> {
  const { scope, rules, now } = deps;
  const tz = input.timeZone;
  // A stable order (the soonest needed first, then by reference): the same chase reads the same way on
  // every run, and the AI's input does not depend on how the database returned the rows.
  const rows = (
    await chasesRepo.chaseCandidates(scope, {
      now: deps.now,
      ...(input.shipmentId ? { shipmentId: input.shipmentId } : {}),
    })
  ).sort(
    (a, b) =>
      (neededBy({ dueAt: a.dueAt }, shipmentOf(a))?.getTime() ?? Infinity) -
        (neededBy({ dueAt: b.dueAt }, shipmentOf(b))?.getTime() ?? Infinity) ||
      a.shipment.ref.localeCompare(b.shipment.ref) ||
      a.label.localeCompare(b.label),
  );
  const lead = rules.documents.chaseLeadTimeHours;
  const clock: ChaseClock = {
    timeZone: tz,
    workingDays: rules.general.workingDays,
    publicHolidays: rules.general.publicHolidays,
    workdayStart: rules.general.workdayStart,
    workdayEnd: rules.general.workdayEnd,
  };

  const contacts = new Map<string, Awaited<ReturnType<typeof chasesRepo.chaseContact>>>();
  const candidates: ChaseCandidate[] = [];
  const byRequirement = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    byRequirement.set(row.requirementId, row);
    const s = row.shipment;
    const party = responsibleParty(row.docType as DocType, s.direction, s.partnerAgentId !== null);
    const orgId =
      party === 'carrier'
        ? s.carrierId
        : party === 'partner_agent'
          ? s.partnerAgentId
          : s.direction === 'export'
            ? (s.customerId ?? s.shipperId)
            : (s.shipperId ?? s.customerId);
    const cacheKey = `${orgId}:${row.shipmentId}`;
    if (orgId && !contacts.has(cacheKey)) {
      contacts.set(
        cacheKey,
        await chasesRepo.chaseContact(scope, { organizationId: orgId, shipmentId: row.shipmentId }),
      );
    }
    const contact = orgId ? (contacts.get(cacheKey) ?? null) : null;
    const requirement: ChaseRequirement = {
      id: row.requirementId,
      shipmentId: row.shipmentId,
      docType: row.docType as DocType,
      status: 'missing',
      dueAt: row.dueAt,
      chaseCount: row.chaseCount,
      lastChasedAt: row.lastChasedAt,
      openChase: row.openChase,
      lastReplyAt: row.lastReplyAt,
      snoozedUntil: row.snoozedUntil,
    };
    const shipment: ChaseShipment = {
      id: row.shipmentId,
      direction: s.direction,
      etd: s.etd,
      eta: s.eta,
      cancelled: s.stage === 'cancelled',
      delivered: s.stage === 'delivered' || s.stage === 'closed',
    };
    candidates.push({ requirement, shipment, contactKey: contact ? `${contact.key}|${cacheKey}` : null });
  }

  // The daily limit counts chases per address, across shipments: the plan groups by address.
  const sentToday = await chasesRepo.chasesDraftedSince(
    scope,
    zonedTime(localDateString(now, tz), '00:00', tz),
  );
  const byAddress = new Map<string, Awaited<ReturnType<typeof chasesRepo.chaseContact>>>();
  for (const c of candidates) {
    if (!c.contactKey) continue;
    const [address, ...rest] = c.contactKey.split('|');
    byAddress.set(address!, contacts.get(rest.join('|')) ?? null);
    c.contactKey = address!;
  }
  const plan = planChases(candidates, { lead, clock, now, sentToday });

  const tenant = await tenantsRepo.getTenant(scope);
  const drafted: string[] = [];
  for (const chase of plan.chases) {
    const contact = chase.contactKey ? byAddress.get(chase.contactKey) : null;
    const items = chase.items.map((i) => byRequirement.get(i.requirementId)!);
    if (!contact) {
      // No one to ask: staff add a contact (a chase cannot go to nobody).
      plan.escalate.push(...items.map((i) => i.requirementId));
      continue;
    }
    const id = await draftChase(deps, { chase, items, contact, tz, signature: tenant.name });
    if (id) drafted.push(id);
  }

  // Missing documents near their date raise the shipment's flag (never lower another check's).
  const missingByShipment = new Map<string, Array<(typeof rows)[number]>>();
  for (const row of rows)
    missingByShipment.set(row.shipmentId, [...(missingByShipment.get(row.shipmentId) ?? []), row]);
  for (const [shipmentId, missing] of missingByShipment) {
    const s = missing[0]!.shipment;
    const flag = missingDocumentsFlag(
      missing.map((m) => ({ dueAt: m.dueAt })),
      { id: shipmentId, direction: s.direction, etd: s.etd, eta: s.eta, cancelled: false },
      lead,
      now,
    );
    await chasesRepo.raiseFlag(scope, { shipmentId, flag, now });
  }

  const escalated = await chasesRepo.escalate(scope, [...new Set(plan.escalate)], now);
  if (escalated.length > 0) await notifyEscalation(deps, escalated, rows);
  return { drafted, escalated, heldBack: plan.heldBack.length };
}

async function draftChase(
  deps: ControllerDeps,
  input: {
    chase: ReturnType<typeof planChases>['chases'][number];
    items: Awaited<ReturnType<typeof chasesRepo.chaseCandidates>>;
    contact: NonNullable<Awaited<ReturnType<typeof chasesRepo.chaseContact>>>;
    tz: string;
    signature: string;
  },
): Promise<string | null> {
  const { scope } = deps;
  const { chase, items, contact, tz } = input;
  const groups = new Map<string, typeof items>();
  for (const item of items) groups.set(item.shipmentId, [...(groups.get(item.shipmentId) ?? []), item]);
  const shipments = [...groups.values()].map((group) => {
    const s = group[0]!.shipment;
    const arrival = s.direction === 'import';
    const at = arrival ? s.eta : (s.etd ?? s.eta);
    const where = arrival ? s.destinationName : s.originName;
    const verb = arrival ? 'arrives in' : s.mode.startsWith('sea') ? 'sails from' : 'departs';
    const keyRefs = [
      ...s.containers
        .slice(0, 2)
        .map((c) => `container ${formatContainerNumber(c.number).replace(/\s/g, '')}`),
      ...(s.mblNo
        ? [`B/L ${s.mblNo}`]
        : s.awbNo
          ? [`AWB ${s.awbNo}`]
          : s.bookingNo
            ? [`booking ${s.bookingNo}`]
            : []),
    ].slice(0, 3);
    return {
      ref: s.ref,
      route: [s.originName, s.destinationName].filter(Boolean).join(' → ') || null,
      keyDate: at ? `${verb}${where ? ` ${where}` : ''} on ${dayText(at, tz)}` : null,
      keyRefs,
      missingDocs: group.map((g) => g.label.charAt(0).toLowerCase() + g.label.slice(1)),
      reason: reasonFor(group[0]!.docType as DocType, s.direction),
    };
  });
  const lead = shipments[0]!;
  const task = await crewTask(
    scope,
    {
      roleKey: 'shipment_controller',
      kind: 'requirements.scan',
      title: [lead.ref, lead.route, lead.keyDate].filter(Boolean).join(' · '),
      subjectType: 'shipment',
      subjectId: items[0]!.shipmentId,
      href: `/app/shipments/${lead.ref}`,
    },
    deps.log,
  );
  await task.step(
    items.length === 1
      ? `${items[0]!.label} still missing`
      : `${items.length} documents still missing · ${items.map((i) => i.label.toLowerCase()).join(', ')}`,
    {
      stage: 'check',
      refs: items.map((i) => ({
        kind: 'rule' as const,
        rule: 'requirement' as const,
        id: i.requirementId,
        label: i.label,
      })),
    },
  );
  if (lead.keyDate)
    await task.step(lead.keyDate.charAt(0).toUpperCase() + lead.keyDate.slice(1), { stage: 'rule' });
  const role = responsibleParty(
    items[0]!.docType as DocType,
    items[0]!.shipment.direction,
    items[0]!.shipment.partnerAgentId !== null,
  );
  const channel = contact.email ? ('email' as const) : ('whatsapp' as const);
  const first = shipments[0]!;
  const docsText = [...new Set(shipments.flatMap((s) => s.missingDocs))].join(', ');
  let subject: string | null = chaseSubject(
    `${docsText} needed`,
    shipments.map((s) => s.ref),
  );
  let body = fallbackBody({
    contact: contact.name,
    shipments,
    chaseNumber: chase.chaseNumber,
    signature: input.signature,
    channel,
  });
  let aiCallId: string | null = null;
  const language = draftLanguage(deps.rules, contact.language);
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'shipment_controller',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'chase.draft',
    input: {
      recipient: {
        name: contact.organizationName,
        contactName: contact.name,
        role,
        language: language,
      },
      shipments,
      chaseNumber: chase.chaseNumber,
      channel,
      signature: input.signature,
    },
    subject: { type: 'shipment', id: items[0]!.shipmentId },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
    memoryScope: { organizationId: contact.organizationId },
  });
  // The AI only words it; without an answer the code's own wording goes to the person.
  if (drafted.ok) {
    subject = drafted.data.subject ?? subject;
    body = drafted.data.body;
    aiCallId = drafted.aiCallId;
  }
  const message =
    channel === 'email'
      ? {
          channel: 'email' as const,
          fromMailboxId: contact.mailboxId,
          to: [{ email: contact.email!, name: contact.name, contactId: contact.contactId }],
          subject: subject!,
          body,
          language: language,
          inReplyToMessageId: contact.inReplyToMessageId,
        }
      : {
          channel: 'whatsapp' as const,
          to: contact.whatsapp!,
          contactId: contact.contactId,
          body,
          language: language,
        };
  const urgent = chase.neededBy !== null && chase.neededBy.getTime() - deps.now.getTime() <= 48 * 3_600_000;
  const title =
    items.length === 1
      ? `Chase: ${items[0]!.label.toLowerCase()} missing`
      : `Chase: ${items.length} documents missing`;
  const keyDate = first.keyDate ? first.keyDate.replace(/^.* on /, '') : null;
  const routine = chase.chaseNumber === 1 && contact.knownRecipient;
  const result = await proposeApproval(
    {
      scope,
      notifier: deps.notifier,
      rules: deps.rules,
      now: deps.now,
      ...(deps.log ? { log: deps.log } : {}),
      ...(deps.execute ? { execute: deps.execute } : {}),
    },
    {
      crewRoleKey: 'shipment_controller',
      kind: 'send_chase',
      policy: routine && policyOn(deps.rules, 'autoSendRoutineChases') ? 'autoSendRoutineChases' : null,
      title,
      summary: [
        shipments.map((s) => s.ref).join(', '),
        keyDate ? `${items[0]!.shipment.direction === 'import' ? 'arrives' : 'leaves'} ${keyDate}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      payload: {
        requirementId: items[0]!.requirementId,
        alsoRequirementIds: items.slice(1).map((i) => i.requirementId),
        message,
      },
      evidence: {
        promptKey: 'chase.draft',
        chaseNumber: chase.chaseNumber,
        recipient: contact.organizationName,
        documents: items.map((i) => i.label),
      },
      subjectType: 'shipment',
      subjectId: items[0]!.shipmentId,
      shipmentId: items[0]!.shipmentId,
      organizationId: contact.organizationId,
      // One chase per requirement set and attempt: a re-run of the same scan finds it.
      idempotencyKey: `send_chase:${items
        .map((i) => i.requirementId)
        .sort()
        .join(',')}:${chase.chaseNumber}`,
      priorityContext: { blockingDocumentWithin48h: urgent },
      aiCallId,
      auditSummary: `Shipment Controller drafted a chase to ${contact.organizationName} for ${shipments.map((s) => s.ref).join(', ')}`,
    },
  );
  if (!result.created) {
    await task.done('Chase already drafted');
    return null;
  }
  await task.step(`Chase drafted to ${contact.organizationName}`, { stage: 'draft' });
  await task.waiting(result.id, 'Waiting for you to approve the chase');
  await chasesRepo.recordChaseDrafted(scope, {
    shipmentIds: items.map((i) => i.shipmentId),
    approvalId: result.id,
    title: `Chase drafted to ${contact.organizationName}: ${docsText}`,
    now: deps.now,
  });
  await writeAudit(scope, {
    action: 'chase.drafted',
    summary: `Shipment Controller drafted a chase to ${contact.organizationName}`,
    subjectType: 'shipment',
    subjectId: items[0]!.shipmentId,
    details: {
      approvalId: result.id,
      requirements: items.map((i) => i.requirementId),
      chaseNumber: chase.chaseNumber,
    },
    feed: true,
  });
  return result.id;
}

/** The code's own wording when the AI is unavailable: the same facts, plainly. */
function fallbackBody(input: {
  contact: string | null;
  shipments: Array<{
    ref: string;
    keyDate: string | null;
    keyRefs: string[];
    missingDocs: string[];
    reason: string | null;
  }>;
  chaseNumber: number;
  signature: string;
  channel: 'email' | 'whatsapp';
}): string {
  const lines = input.shipments.map(
    (s) =>
      `${s.ref}${s.keyRefs.length ? ` (${s.keyRefs.join(', ')})` : ''}${s.keyDate ? `, which ${s.keyDate}` : ''}: we still need the ${s.missingDocs.join(' and ')}${s.reason ? ` ${s.reason}` : ''}.`,
  );
  const ask =
    input.chaseNumber >= 2
      ? 'This is a reminder of our earlier request. Could you send them today?'
      : 'Could you send them as soon as possible?';
  if (input.channel === 'whatsapp')
    return [`Hello ${input.contact ?? ''}`.trim() + ',', ...lines, ask].join('\n');
  return [`Dear ${input.contact ?? 'team'},`, '', ...lines, '', ask, '', 'Thank you,', input.signature].join(
    '\n',
  );
}

/** A person takes over: the shipment's owner, else the operations team (in-app, once per requirement). */
async function notifyEscalation(
  deps: ControllerDeps,
  shipmentIds: string[],
  rows: Awaited<ReturnType<typeof chasesRepo.chaseCandidates>>,
): Promise<void> {
  const team = (await usersRepo.listUsers(deps.scope)).filter((u) => u.role !== 'operator' && u.isActive);
  for (const shipmentId of shipmentIds) {
    const row = rows.find((r) => r.shipmentId === shipmentId);
    if (!row) continue;
    const owner = row.shipment.assignedUserId;
    const recipients = owner ? [owner] : team.filter((u) => u.department === 'operations').map((u) => u.id);
    if (recipients.length === 0) continue;
    try {
      await deps.notifier.notify({
        tenantId: deps.scope.tenantId,
        recipients: recipients.map((userId) => ({ userId })),
        channels: ['in_app'],
        kind: 'escalation',
        title: `${row.shipment.ref}: documents still missing`,
        body: 'Chased three times without an answer, or no one to ask. Please follow up yourself.',
        link: `/app/shipments/${row.shipment.ref}`,
        traceId: deps.scope.ctx.traceId,
      });
    } catch (error) {
      deps.log?.warn({ event: 'chase.escalation_notify_failed', shipmentId, err: error });
    }
  }
}
