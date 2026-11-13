import { callAi, type AiRuntime } from '@marsa/ai';
import { isAdvisoryEmail } from '@marsa/core/advisories';
import {
  classifiedLabel,
  linkedLabel,
  newMessageLabel,
  newMessageTitle,
  referencesLabel,
} from '@marsa/core/step-labels';
import { formatNumber } from '@marsa/core/format';
import type { LinkMethod, MessageClassification, MessageStatus } from '@marsa/core/enums';
import {
  emailDomain,
  isAutoReply,
  bounceDetails,
  isDeliveryFailure,
  isFreeMailDomain,
  isOwnPeople,
  isSentByMarsa,
  isNewsletter,
  isNoiseAttachment,
  truncateForAi,
} from '@marsa/core/inbound';
import { aiRefKind, decideCodeLink, isShipmentRelated, replyToIds, type CodeLink } from '@marsa/core/linking';
import {
  bookingTokens,
  chooseShipment,
  extractReferences,
  REF_STRENGTH,
  stripQuotedHistory,
  type RefHit,
  type RefKind,
} from '@marsa/core/ref-extract';
import { reachesCrew } from '@marsa/core/rate-memory';
import type { Rules } from '@marsa/core/rules';
import { aiThresholds, confidenceBand } from '@marsa/core/thresholds';
import {
  approvalContextRepo,
  approvalsRepo,
  inboxRepo,
  organizationsRepo,
  quotesRepo,
  rateRequestsRepo,
  salesRepo,
  tenantsRepo,
  usersRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { rateRequestRefOf } from '../procurement-officer/parse-reply';
import { quoteNumbersIn } from '../sales-coordinator/replies';
import { crewTask, type CrewTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';
import { coordinatorSettings, isIgnoredSender } from './settings';

// The Operations Coordinator's work on one stored message (02 §3.1 steps 2–8): ignore rules, the sender,
// the thread, references, AI classification, the AI link fallback, and the outcome with its timeline
// events and follow-up work. Code decides links from references and threads; the AI only classifies
// and suggests among shipments code picked. Nothing here sends anything outside the tenant: uncertain
// links become `link_message` approvals for a person.

export interface CoordinatorDeps {
  /** Scoped to the tenant, acting as the Operations Coordinator. */
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  /** The tenant's business "now". */
  now: Date;
  /** The demo anchor's "now", for recorded AI answers (D21). */
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

/** Work for other crew members, queued by the job once their queues exist (M6–M8). */
export type Downstream =
  | { job: 'document.extract'; payload: { messageId: string; fileId: string } }
  | { job: 'quote.price'; payload: { messageId: string; answerMessageId?: string } }
  | { job: 'quotes.reply_received'; payload: { messageId: string } }
  | { job: 'rates.parse_reply'; payload: { messageId: string } }
  | { job: 'ar.read_reply'; payload: { messageId: string } }
  | { job: 'tracking.read'; payload: { messageId: string } }
  | { job: 'advisory.read'; payload: { messageId: string } };

/** Who picks up each follow-up job (the trace's "Handed to …"). */
const DOWNSTREAM_CREW: Record<Downstream['job'], string> = {
  'document.extract': 'Documentation Officer',
  'quote.price': 'Pricing Officer',
  'quotes.reply_received': 'Sales Coordinator',
  'rates.parse_reply': 'Procurement Officer',
  'ar.read_reply': 'Credit Controller',
  'tracking.read': 'Operations Coordinator',
  'advisory.read': 'Shipment Controller',
};

export type ProcessOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'already_processed' | 'history' }
  | { kind: 'ignored'; reason: string; shipmentId: string | null }
  | {
      kind: 'processed';
      status: Extract<MessageStatus, 'processed' | 'needs_review'>;
      classification: MessageClassification | null;
      shipmentId: string | null;
      method: LinkMethod | null;
      approvalId: string | null;
      downstream: Downstream[];
    };

/** The AI provider is unavailable: the message stays `new` and the job retries (edge case 13). */
export class AiUnavailable extends Error {}

const LINK_CANDIDATE_DAYS = 90;
const MAX_REF_TEXT = 100_000;
const REPLY_OR_FORWARD = /^\s*(re|fwd?|aw|tr|wg|رد|إعادة توجيه)\s*:/i;

export async function processMessage(deps: CoordinatorDeps, messageId: string): Promise<ProcessOutcome> {
  const trace: { task: CrewTask | null } = { task: null };
  try {
    const outcome = await processOne(deps, messageId, trace);
    const task = trace.task;
    if (task) {
      if (outcome.kind === 'ignored') await task.done(`Set aside · ${outcome.reason.replace(/_/g, ' ')}`);
      else if (outcome.kind === 'processed' && outcome.approvalId)
        await task.waiting(outcome.approvalId, 'Asked you which shipment it is about');
      else if (outcome.kind === 'processed')
        await task.done(
          outcome.status === 'needs_review' ? 'Left for a person in Inbox' : 'Done · next email',
        );
      else await task.done('Already handled');
    }
    return outcome;
  } catch (error) {
    await trace.task?.failed();
    throw error;
  }
}

async function processOne(
  deps: CoordinatorDeps,
  messageId: string,
  trace: { task: CrewTask | null },
): Promise<ProcessOutcome> {
  const { scope } = deps;
  const m = await inboxRepo.getForProcessing(scope, messageId);
  if (!m) return { kind: 'skipped', reason: 'not_found' };
  // A past email (M14) is read for rate memory only: the coordinator never acts on it.
  if (!reachesCrew(m.source)) return { kind: 'skipped', reason: 'history' };
  // Safe to run twice (02 §4.5): only a new message is processed.
  if (m.status !== 'new') return { kind: 'skipped', reason: 'already_processed' };
  const channel = m.channel === 'whatsapp' ? 'whatsapp' : 'email';
  trace.task = await crewTask(
    scope,
    {
      roleKey: 'operations_coordinator',
      kind: 'message.process',
      title: newMessageTitle(channel, m.fromName ?? m.fromAddress, m.subject, m.attachments.length),
      subjectType: 'message',
      subjectId: m.id,
      href: `/app/inbox/${m.id}`,
    },
    deps.log,
  );
  await trace.task.step(newMessageLabel(channel, m.fromName ?? m.fromAddress, m.subject), {
    stage: 'read',
    refs: [{ kind: 'record', type: 'message', id: m.id, label: m.subject ?? 'Message' }],
  });

  const tenant = await tenantsRepo.getTenant(scope);
  const settings = coordinatorSettings(await tenantsRepo.crewSettings(scope, 'operations_coordinator'));
  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);

  // Step 3: the sender. A free-mail domain never identifies an organization (edge case 7).
  const domain = emailDomain(m.fromAddress);
  const sender = await inboxRepo.findSender(scope, {
    email: m.fromAddress,
    domain,
    domainUsable: !isFreeMailDomain(domain, settings.freeMailDomains),
  });

  // Steps 4–5: thread and references (quoted history removed first, attachment names included).
  const body = stripQuotedHistory(m.bodyText ?? '', { subject: m.subject });
  // References are read in the first 100,000 characters: enough for any real email, bounded for huge ones.
  const bodyPart = [body.slice(0, MAX_REF_TEXT), ...m.attachments.map((a) => a.filename)].join('\n');
  const text = [m.subject ?? '', bodyPart].join('\n');
  const extract = (t: string) =>
    extractReferences(t, { tenantPrefix: tenant.refPrefix, customPatterns: settings.extraRefPatterns });
  const refs = extract(text);
  if (refs.length > 0)
    await trace.task.step(referencesLabel(refs.map((r) => r.value)), {
      stage: 'extract',
      refs: refs.slice(0, 6).map((r) => ({
        kind: 'quote' as const,
        source: 'message' as const,
        id: m.id,
        field: r.kind,
        text: r.value,
      })),
    });
  const code = await codeLink(scope, m, { text, bodyPart, refs, bodyRefs: extract(bodyPart) });

  // Step 2: ignore rules (they still keep a deterministic link, so the email shows on its shipment).
  const ignoredReason =
    isSentByMarsa(m.headers) || (await inboxRepo.isOwnMessage(scope, m.internetMessageId))
      ? 'sent_by_marsa'
      : isDeliveryFailure(m.fromAddress, m.subject)
        ? 'delivery_failure'
        : isAutoReply(m.headers, m.subject)
          ? 'auto_reply'
          : isIgnoredSender(m.fromAddress, settings.ignoreSenders)
            ? 'ignored_sender'
            : isNewsletter(m.headers, refs.length)
              ? 'newsletter'
              : null;
  if (ignoredReason === 'delivery_failure') await handleBounce(deps, m);
  if (ignoredReason) return ignore(deps, m.id, ignoredReason, sender, code);

  // Step 6: classification.
  const truncated = truncateForAi(body);
  const ctx = {
    tenantId: scope.tenantId,
    traceId: scope.ctx.traceId,
    crewRoleKey: 'operations_coordinator' as const,
    anchor: deps.anchor ?? null,
  };
  const classified = await callAi(deps.ai, {
    ctx,
    promptKey: 'message.classify',
    input: {
      channel: m.channel,
      mailboxPurpose: await tenantsRepo.mailboxPurpose(scope, m.mailboxId),
      from: { address: m.fromAddress, name: m.fromName },
      subject: m.subject,
      bodyText: truncated.text,
      attachments: m.attachments.map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
      regexReferences: refs.map((r) => ({ kind: aiRefKind(r.kind), value: r.value })),
    },
    subject: { type: 'message', id: m.id },
    jobId: deps.jobId,
    memoryScope: { organizationId: sender.organizationId },
  });
  if (!classified.ok) {
    if (classified.error.retryable) throw new AiUnavailable(classified.error.message);
    // An answer that cannot be used (blocked, invalid twice): a person sorts it; nothing is lost.
    const written = await inboxRepo.applyProcessing(
      scope,
      m.id,
      {
        status: 'needs_review',
        ...sender,
        ...linkFields(code),
        processingError: `Classification failed: ${classified.error.message}`.slice(0, 500),
        aiCallIds: classified.aiCallId ? [classified.aiCallId] : [],
      },
      undefined,
      { onlyIfNew: true },
    );
    if (!written) return { kind: 'skipped', reason: 'already_processed' };
    return {
      kind: 'processed',
      status: 'needs_review',
      classification: null,
      shipmentId: code.kind === 'link' ? code.shipmentId : null,
      method: code.kind === 'link' ? code.method : null,
      approvalId: null,
      downstream: [],
    };
  }
  const c = classified.data;
  const sure = classified.confidence >= thresholds.classification;
  // Only a confident "automatic reply" hides an email: a misread never makes a customer's email vanish.
  if (c.isAutoReply && sure) return ignore(deps, m.id, 'auto_reply', sender, code, [classified.aiCallId]);
  // A partner answering our "[RR-n]" request is a rate reply, whatever the model read (D28): it must
  // never be priced as a customer's quote request or lost as "other".
  const partnerReply = await isPartnerRateReply(scope, m, sender.organizationId);
  const classification: MessageClassification = partnerReply
    ? 'rate_reply'
    : sure
      ? c.classification
      : 'other';
  const aiCallIds = [classified.aiCallId];
  await trace.task.step(classifiedLabel(classification.replace(/_/g, ' '), sure), { stage: 'rule' });

  // Step 3, edge case 12: an unknown sender asking for a price becomes a customer to review. Never one of
  // the client's own people (a forward Marsa could not unwrap is filed under the colleague who sent it):
  // their company domain would then match every later email of the client's staff to that "customer".
  if (
    sure &&
    classification === 'quote_request' &&
    !sender.organizationId &&
    m.fromAddress &&
    !isOwnPeople(
      m.fromAddress,
      (await usersRepo.listUsers(scope)).map((u) => u.email),
    )
  ) {
    const org = await organizationsRepo.createOrganization(scope, {
      name: m.fromName?.trim() || domain || m.fromAddress,
      kind: 'customer',
      emails: [m.fromAddress],
      tags: ['needs_review'],
      notes: 'Created by the Operations Coordinator from a quote request.',
    });
    sender.organizationId = org.id;
  }

  // Steps 5 and 7: the link.
  let link: { shipmentId: string; method: LinkMethod; confidence: number; alsoMentioned: string[] } | null =
    code.kind === 'link' ? code : null;
  let reviewCandidates: string[] = code.kind === 'ambiguous' ? code.candidates.slice(0, 10) : [];
  let suggested: string | null = null;
  let needsPerson = !sure || code.kind === 'ambiguous';
  if (!link && code.kind === 'none' && sure && isShipmentRelated(classification)) {
    const candidates = await inboxRepo.linkCandidates(scope, {
      organizationId: sender.organizationId,
      since: new Date(deps.now.getTime() - LINK_CANDIDATE_DAYS * 86_400_000),
    });
    if (candidates.length === 0) {
      // About a shipment, but none is open for this sender: a person looks at it.
      needsPerson = true;
    } else {
      const answer = await callAi(deps.ai, {
        ctx,
        promptKey: 'message.link_shipment',
        input: {
          message: {
            subject: m.subject,
            summary: c.summary,
            from: { address: m.fromAddress, name: m.fromName },
            references: c.references.map((r) => ({ kind: r.kind, value: r.value })),
          },
          candidates: candidates.map((x) => ({
            shipmentId: x.shipmentId,
            ref: x.ref,
            customer: x.customer,
            route: [x.originName, x.destinationName].filter(Boolean).join(' → ') || null,
            mode: x.mode,
            eta: x.eta ? x.eta.toISOString().slice(0, 10) : null,
            keyRefs: x.keyRefs.slice(0, 6),
          })),
        },
        subject: { type: 'message', id: m.id },
        jobId: deps.jobId,
        memoryScope: { organizationId: sender.organizationId },
      });
      if (answer.aiCallId) aiCallIds.push(answer.aiCallId);
      const pick = answer.ok ? answer.data.shipmentId : null;
      const band = answer.ok ? confidenceBand(answer.confidence, thresholds) : 'unused';
      // A pick among shipments of other customers is a suggestion at most, never a link (B52).
      const ownPick = candidates.some((x) => x.shipmentId === pick && x.ownOrganization);
      if (pick && band === 'accepted' && ownPick) {
        link = {
          shipmentId: pick,
          method: 'ai',
          confidence: answer.ok ? answer.confidence : 0,
          alsoMentioned: [],
        };
      } else {
        // Not sure enough (or the AI failed): a person picks among the top three (06 §8.3).
        suggested = pick && band !== 'unused' ? pick : null;
        const ordered = [...(pick ? [pick] : []), ...candidates.map((x) => x.shipmentId)];
        reviewCandidates = [...new Set(ordered)].slice(0, 3);
        needsPerson = true;
      }
    }
  }

  // Step 8: the outcome, its timeline events and the work for other crew members.
  // Unsure what the email is (step 6), or no shipment found for it: a person looks, link or not.
  const status = !sure || (needsPerson && !link) ? 'needs_review' : 'processed';
  const title = (c.summary || m.subject || '(no subject)').slice(0, 200);
  const written = await inboxRepo.applyProcessing(
    scope,
    m.id,
    {
      status,
      classification,
      classificationConfidence: classified.confidence,
      language: c.language,
      summary: c.summary,
      ...sender,
      shipmentId: link?.shipmentId ?? null,
      linkMethod: link?.method ?? null,
      linkConfidence: link?.confidence ?? null,
      processingError: null,
      aiCallIds,
    },
    link ? { title, alsoMentioned: link.alsoMentioned, occurredAt: m.receivedAt ?? deps.now } : undefined,
    // A person who linked it meanwhile, or another run of this job, wins (B52).
    { onlyIfNew: true },
  );
  if (!written) return { kind: 'skipped', reason: 'already_processed' };

  let approvalId: string | null = null;
  if (!link && reviewCandidates.length > 0) {
    const refsOf = await approvalContextRepo.shipmentRefs(scope, reviewCandidates);
    const proposed = await proposeApproval(
      { scope, notifier: deps.notifier, rules: deps.rules, now: deps.now, log: deps.log },
      {
        crewRoleKey: 'operations_coordinator',
        kind: 'link_message',
        title: `Which shipment is “${(m.subject ?? 'this email').slice(0, 80)}” about?`,
        summary: `${m.fromName ?? m.fromAddress ?? 'Unknown sender'} · ${refsOf.map((r) => r.ref).join(', ')}`,
        payload: { messageId: m.id, candidateShipmentIds: reviewCandidates, chosenShipmentId: suggested },
        evidence: { promptKey: 'message.link_shipment', summary: c.summary },
        organizationId: sender.organizationId,
        idempotencyKey: `link_message:${m.id}`,
        priority: 'normal',
        aiCallId: aiCallIds.at(-1) ?? null,
      },
    );
    approvalId = proposed.id;
  }

  // A customer answering a quote we sent (its thread, or its number) goes to the Sales Coordinator, never
  // back to pricing as a new request (02 §3.8 replies).
  const answersQuote =
    sender.organizationId !== null &&
    classification !== 'rate_reply' &&
    classification !== 'supplier_invoice' &&
    (await salesRepo.quoteForReply(scope, {
      // A new request written in an old quote's thread ("also quote Jebel Ali → Mombasa") is priced;
      // it answers the old quote only when it names it.
      threadId: classification === 'quote_request' ? null : m.threadId,
      organizationId: sender.organizationId,
      numbers: quoteNumbersIn(`${m.subject ?? ''}\n${m.bodyText ?? ''}`),
    })) !== null;
  // A customer answering the Pricing Officer's question about missing details (B257): the same quote
  // continues from the original request and this answer, never a new quote from the answer alone.
  const resumes =
    !answersQuote &&
    m.direction === 'inbound' &&
    classification !== 'rate_reply' &&
    classification !== 'supplier_invoice' &&
    // Without a thread (WhatsApp), a new request from the same customer is its own quote, not the answer.
    !(m.threadId === null && classification === 'quote_request')
      ? await quotesRepo.quoteAwaitingAnswer(scope, {
          threadId: m.threadId,
          fromAddress: m.fromAddress,
          organizationId: sender.organizationId,
          now: deps.now,
        })
      : null;
  // A carrier's advisory (a new surcharge, a port switch), by code (B264): Disruption Watch reads it.
  const senderKind = sender.organizationId
    ? ((await organizationsRepo.getOrganization(scope, sender.organizationId))?.kind ?? null)
    : null;
  const advisory =
    m.direction === 'inbound' &&
    classification !== 'rate_reply' &&
    classification !== 'quote_request' &&
    !answersQuote &&
    isAdvisoryEmail({ subject: m.subject, body, senderKind });
  const downstream = [
    ...resumeQuote(followUps(m.id, classification, m.attachments, answersQuote, partnerReply), m.id, resumes),
    ...(advisory ? [{ job: 'advisory.read' as const, payload: { messageId: m.id } }] : []),
  ];
  const linkedRef = link ? (await approvalContextRepo.shipmentRefs(scope, [link.shipmentId]))[0]?.ref : null;
  await trace.task.step(
    linkedRef
      ? linkedLabel(linkedRef, null)
      : approvalId
        ? `${formatNumber(reviewCandidates.length)} possible shipments · asked you to pick`
        : 'No shipment to link it to',
    {
      stage: 'link',
      refs:
        link && linkedRef
          ? [{ kind: 'record', type: 'shipment', id: link.shipmentId, label: linkedRef }]
          : [],
    },
  );
  const handedTo = [
    ...new Set(
      downstream.map((d) => DOWNSTREAM_CREW[d.job]).filter((who) => who !== 'Operations Coordinator'),
    ),
  ];
  if (handedTo.length > 0) await trace.task.step(`Handed to ${handedTo.join(' and ')}`, { stage: 'send' });
  await writeAudit(scope, {
    action: 'message.processed',
    summary: linkedRef
      ? `Operations Coordinator linked “${title}” to ${linkedRef}`
      : status === 'needs_review'
        ? `Operations Coordinator needs a person for “${title}”`
        : `Operations Coordinator sorted “${title}” as ${classification.replace('_', ' ')}`,
    subjectType: 'message',
    subjectId: m.id,
    details: {
      classification,
      linkMethod: link?.method ?? null,
      status,
      downstream: downstream.map((d) => d.job),
    },
    aiCallId: classified.aiCallId,
  });

  return {
    kind: 'processed',
    status,
    classification,
    shipmentId: link?.shipmentId ?? null,
    method: link?.method ?? null,
    approvalId,
    downstream,
  };
}

type Message = NonNullable<Awaited<ReturnType<typeof inboxRepo.getForProcessing>>>;

/**
 * Steps 4–5 in code: every candidate is looked up against stored references (a B/L or booking without
 * its keyword counts only when it equals a stored value, which is exactly what the lookup finds), then
 * the thread and the references decide together. In a reply or a forward, references in the new text
 * win over one left in the subject (edge case 3: "Fwd: KCS-10318 docs" about a new booking).
 */
async function codeLink(
  scope: TenantDb,
  m: Message,
  input: {
    text: string;
    bodyPart: string;
    refs: ReturnType<typeof extractReferences>;
    bodyRefs: ReturnType<typeof extractReferences>;
  },
): Promise<CodeLink> {
  const useful = input.refs.filter((r) => r.kind !== 'quote');
  const tokens = bookingTokens(input.text).filter((t) => !useful.some((r) => r.value === t));
  const found = await inboxRepo.shipmentsByReferences(scope, [...useful.map((r) => r.value), ...tokens]);
  const hitOf = (r: { kind: RefKind; strength: number; value: string }): RefHit => ({
    kind: r.kind,
    strength: r.strength,
    shipmentIds: found.get(r.value) ?? [],
  });
  const tokenHits = tokens.map((t) => hitOf({ kind: 'booking', strength: REF_STRENGTH.booking, value: t }));
  const all = [...useful.map(hitOf), ...tokenHits];
  const thread = await inboxRepo.threadShipment(scope, {
    messageId: m.id,
    threadExternalId: m.threadExternalId,
    replyTo: replyToIds(m.headers),
  });
  if (REPLY_OR_FORWARD.test(m.subject ?? '')) {
    const bodyValues = new Set(input.bodyRefs.map((r) => r.value));
    const bodyTokens = new Set(bookingTokens(input.bodyPart));
    const fromBody = chooseShipment([
      ...useful.filter((r) => bodyValues.has(r.value)).map(hitOf),
      ...tokens
        .filter((t) => bodyTokens.has(t))
        .map((t) => hitOf({ kind: 'booking', strength: REF_STRENGTH.booking, value: t })),
    ]);
    if (fromBody.decision === 'link') {
      const others = [...new Set(all.flatMap((h) => h.shipmentIds))].filter(
        (id) => id !== fromBody.shipmentId,
      );
      return decideCodeLink(thread, {
        ...fromBody,
        alsoMentioned: [...new Set([...fromBody.alsoMentioned, ...others])],
      });
    }
  }
  return decideCodeLink(thread, chooseShipment(all));
}

function linkFields(code: CodeLink) {
  return code.kind === 'link'
    ? { shipmentId: code.shipmentId, linkMethod: code.method, linkConfidence: code.confidence }
    : {};
}

async function ignore(
  deps: CoordinatorDeps,
  messageId: string,
  reason: string,
  sender: { organizationId: string | null; contactId: string | null },
  code: CodeLink,
  aiCallIds: string[] = [],
): Promise<ProcessOutcome> {
  const written = await inboxRepo.applyProcessing(
    deps.scope,
    messageId,
    {
      status: 'ignored',
      ignoredReason: reason,
      classification: 'other',
      ...sender,
      ...linkFields(code),
      aiCallIds,
    },
    undefined,
    { onlyIfNew: true },
  );
  if (!written) return { kind: 'skipped', reason: 'already_processed' };
  return { kind: 'ignored', reason, shipmentId: code.kind === 'link' ? code.shipmentId : null };
}

/** The subject names an open rate request and the sender is one of the partners it went to. */
async function isPartnerRateReply(
  scope: TenantDb,
  m: { subject: string | null; fromAddress: string | null },
  organizationId: string | null,
): Promise<boolean> {
  const ref = rateRequestRefOf(m.subject);
  const request = ref ? await rateRequestsRepo.requestByRef(scope, ref) : null;
  // A late reply to a request closed at its deadline is still a rate reply (B256); one never sent is not.
  if (!request || request.status === 'drafted') return false;
  if (request.status === 'closed' && typeof request.lane.sentAt !== 'string') return false;
  const from = (m.fromAddress ?? '').toLowerCase();
  const domain = from.split('@')[1] ?? '';
  return request.recipients.some(
    (r) =>
      (organizationId !== null && r.partnerId === organizationId) ||
      r.emails.some((e) => e.toLowerCase() === from) ||
      (domain !== '' && r.emailDomains.includes(domain)),
  );
}

/** Step 8's follow-up work: documents to read, a quote to price, a rate reply, a payment reply. */
export function followUps(
  messageId: string,
  classification: MessageClassification,
  attachments: Array<{ id: string; filename: string; mimeType: string; sizeBytes: number }>,
  answersQuote = false,
  /** A partner's answer to one of our requests; an unsolicited "rate reply" is not (B282). */
  partnerReply = true,
): Downstream[] {
  // Every file is identified first, a supplier invoice's too: the invoice goes on to the Accounts Payable
  // Officer (document.extract queues invoice.process for it) and a POD or B/L sent with it still reaches
  // the shipment's documents instead of being read as a bill.
  // A supplier's rate sheet (PDF, Excel) in a reply to our request is read by the Procurement Officer
  // with the reply (B252): it is not a shipment document to identify.
  // B282: prices nobody asked for (a rate sheet sent on its own) are not a reply the Procurement Officer
  // can match: their files are identified like any other, so a rate sheet is offered for import.
  const out: Downstream[] = (classification === 'rate_reply' && partnerReply ? [] : attachments)
    .filter(
      (a) =>
        !isNoiseAttachment({
          filename: a.filename,
          contentType: a.mimeType,
          sizeBytes: a.sizeBytes,
          isInline: false,
        }),
    )
    .map((a) => ({ job: 'document.extract' as const, payload: { messageId, fileId: a.id } }));
  if (answersQuote) out.push({ job: 'quotes.reply_received', payload: { messageId } });
  else if (classification === 'quote_request') out.push({ job: 'quote.price', payload: { messageId } });
  if (classification === 'rate_reply') out.push({ job: 'rates.parse_reply', payload: { messageId } });
  // About money owed (a reply to a reminder): the Credit Controller reads it (02 §3.11 edge cases).
  if (classification === 'payment') out.push({ job: 'ar.read_reply', payload: { messageId } });
  // A carrier's or airline's status email: its milestones are read (FEATURES-WOW §6).
  if (classification === 'shipment_update') out.push({ job: 'tracking.read', payload: { messageId } });
  return out;
}

/** The answer goes to pricing as the quote it answers, in place of a new request (B257). */
export function resumeQuote(
  downstream: Downstream[],
  messageId: string,
  resumes: { requestMessageId: string } | null,
): Downstream[] {
  if (!resumes) return downstream;
  return [
    ...downstream.filter((d) => d.job !== 'quote.price'),
    { job: 'quote.price', payload: { messageId: resumes.requestMessageId, answerMessageId: messageId } },
  ];
}

/**
 * A delivery failure (02 §3.3 edge case "chase bounced"): the email it returns, found by the Message-ID it
 * quotes or the failed address, has its approval failed with the reason, and the person who approved it
 * is told. The notice itself stays ignored (never a reply, never chased).
 */
async function handleBounce(
  deps: CoordinatorDeps,
  m: { id: string; bodyText: string | null; headers: Record<string, string> },
): Promise<void> {
  const { scope, now } = deps;
  const details = bounceDetails(m.bodyText, m.headers);
  const original = await inboxRepo.bouncedOriginal(scope, {
    messageIds: details.messageIds,
    recipients: details.recipients,
    since: new Date(now.getTime() - 3 * 86_400_000),
  });
  if (!original) return;
  const reason =
    details.reason ??
    (details.recipients[0] ? `${details.recipients[0]} did not receive it` : 'returned by the mail system');
  const bounced = await approvalsRepo.markBounced(scope, original.approvalId, reason, now);
  if (!bounced?.decidedBy) return;
  await deps.notifier
    .notify({
      tenantId: scope.tenantId,
      recipients: [{ userId: bounced.decidedBy }],
      channels: ['in_app'],
      kind: 'system',
      title: `“${bounced.title}” bounced`,
      body: reason,
      link: `/app/approvals/${original.approvalId}`,
      traceId: scope.ctx.traceId,
    })
    .catch((error: unknown) => deps.log?.warn({ event: 'bounce.notify_failed', err: error }));
}
