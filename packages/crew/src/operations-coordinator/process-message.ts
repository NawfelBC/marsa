import { callAi, type AiRuntime } from '@marsa/ai';
import type { LinkMethod, MessageClassification, MessageStatus } from '@marsa/core/enums';
import {
  emailDomain,
  isAutoReply,
  isFreeMailDomain,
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
} from '@marsa/core/ref-extract';
import type { Rules } from '@marsa/core/rules';
import { aiThresholds, confidenceBand } from '@marsa/core/thresholds';
import {
  approvalContextRepo,
  inboxRepo,
  organizationsRepo,
  tenantsRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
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
  | { job: 'quote.price'; payload: { messageId: string } }
  | { job: 'invoice.process'; payload: { messageId: string } }
  | { job: 'rates.parse_reply'; payload: { messageId: string } };

export type ProcessOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'already_processed' }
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

export async function processMessage(deps: CoordinatorDeps, messageId: string): Promise<ProcessOutcome> {
  const { scope } = deps;
  const m = await inboxRepo.getForProcessing(scope, messageId);
  if (!m) return { kind: 'skipped', reason: 'not_found' };
  // Safe to run twice (02 §4.5): only a new message is processed.
  if (m.status !== 'new') return { kind: 'skipped', reason: 'already_processed' };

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
  const text = [m.subject ?? '', body, ...m.attachments.map((a) => a.filename)].join('\n');
  const refs = extractReferences(text, {
    tenantPrefix: tenant.refPrefix,
    customPatterns: settings.extraRefPatterns,
  });
  const code = await codeLink(scope, m, text, refs);

  // Step 2: ignore rules (they still keep a deterministic link, so the email shows on its shipment).
  const ignoredReason = (await inboxRepo.isOwnMessage(scope, m.internetMessageId))
    ? 'sent_by_marsa'
    : isAutoReply(m.headers, m.subject)
      ? 'auto_reply'
      : isIgnoredSender(m.fromAddress, settings.ignoreSenders)
        ? 'ignored_sender'
        : isNewsletter(m.headers, refs.length)
          ? 'newsletter'
          : null;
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
    await inboxRepo.applyProcessing(scope, m.id, {
      status: 'needs_review',
      ...sender,
      ...linkFields(code),
      processingError: `Classification failed: ${classified.error.message}`.slice(0, 500),
      aiCallIds: classified.aiCallId ? [classified.aiCallId] : [],
    });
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
  if (c.isAutoReply) return ignore(deps, m.id, 'auto_reply', sender, code, [classified.aiCallId]);
  const sure = classified.confidence >= thresholds.classification;
  const classification: MessageClassification = sure ? c.classification : 'other';
  const aiCallIds = [classified.aiCallId];

  // Step 3, edge case 12: an unknown sender asking for a price becomes a customer to review.
  if (sure && classification === 'quote_request' && !sender.organizationId && m.fromAddress) {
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
      if (pick && band === 'accepted') {
        link = {
          shipmentId: pick,
          method: 'ai',
          confidence: answer.ok ? answer.confidence : 0,
          alsoMentioned: [],
        };
      } else {
        // Not sure enough (or the AI failed): a person picks among the top three (06 §8.3).
        suggested = pick && band === 'review' ? pick : null;
        const ordered = [...(pick ? [pick] : []), ...candidates.map((x) => x.shipmentId)];
        reviewCandidates = [...new Set(ordered)].slice(0, 3);
        needsPerson = true;
      }
    }
  }

  // Step 8: the outcome, its timeline events and the work for other crew members.
  const status = needsPerson && !link ? 'needs_review' : 'processed';
  const title = (c.summary || m.subject || '(no subject)').slice(0, 200);
  await inboxRepo.applyProcessing(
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
      processingError: truncated.truncated ? 'Body truncated for AI (over 8,000 characters)' : null,
      aiCallIds,
    },
    link ? { title, alsoMentioned: link.alsoMentioned, occurredAt: m.receivedAt ?? deps.now } : undefined,
  );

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

  const downstream = followUps(m.id, classification, m.attachments);
  const linkedRef = link ? (await approvalContextRepo.shipmentRefs(scope, [link.shipmentId]))[0]?.ref : null;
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
 * the thread and the references decide together.
 */
async function codeLink(
  scope: TenantDb,
  m: Message,
  text: string,
  refs: ReturnType<typeof extractReferences>,
): Promise<CodeLink> {
  const useful = refs.filter((r) => r.kind !== 'quote');
  const tokens = bookingTokens(text).filter((t) => !useful.some((r) => r.value === t));
  const found = await inboxRepo.shipmentsByReferences(scope, [...useful.map((r) => r.value), ...tokens]);
  const hits: RefHit[] = [
    ...useful.map((r) => ({ kind: r.kind, strength: r.strength, shipmentIds: found.get(r.value) ?? [] })),
    ...tokens.map((t) => ({
      kind: 'booking' as const,
      strength: REF_STRENGTH.booking,
      shipmentIds: found.get(t) ?? [],
    })),
  ];
  const thread = await inboxRepo.threadShipment(scope, {
    messageId: m.id,
    threadExternalId: m.threadExternalId,
    replyTo: replyToIds(m.headers),
  });
  return decideCodeLink(thread, chooseShipment(hits));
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
  await inboxRepo.applyProcessing(deps.scope, messageId, {
    status: 'ignored',
    ignoredReason: reason,
    ...sender,
    ...linkFields(code),
    aiCallIds,
  });
  return { kind: 'ignored', reason, shipmentId: code.kind === 'link' ? code.shipmentId : null };
}

/** Step 8's follow-up work: documents to read, a quote to price, an invoice to check, a rate reply. */
export function followUps(
  messageId: string,
  classification: MessageClassification,
  attachments: Array<{ id: string; filename: string; mimeType: string; sizeBytes: number }>,
): Downstream[] {
  const out: Downstream[] = attachments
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
  if (classification === 'quote_request') out.push({ job: 'quote.price', payload: { messageId } });
  if (classification === 'supplier_invoice') out.push({ job: 'invoice.process', payload: { messageId } });
  if (classification === 'rate_reply') out.push({ job: 'rates.parse_reply', payload: { messageId } });
  return out;
}
