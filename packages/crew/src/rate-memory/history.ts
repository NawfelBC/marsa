import { callAi, type AiRuntime } from '@marsa/ai';
import {
  emailDomain,
  isAutoReply,
  isDeliveryFailure,
  isFreeMailDomain,
  isNewsletter,
  isSentByMarsa,
  truncateForAi,
} from '@marsa/core/inbound';
import { aiRefKind } from '@marsa/core/linking';
import { observeCandidate, reachesCrew } from '@marsa/core/rate-memory';
import { extractReferences, stripQuotedHistory } from '@marsa/core/ref-extract';
import { aiThresholds } from '@marsa/core/thresholds';
import { inboxRepo, organizationsRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { coordinatorSettings } from '../operations-coordinator/settings';

// A past email (M14 history import): read for rate memory, nothing else. It is never handed to the
// Operations Coordinator, so no link, approval, draft, chase, rate request, notification, task, memory
// proposal or organization comes from it. Inbound mail is classified with the coordinator's own prompt
// (the class decides whether it is worth reading for prices); outbound mail is the forwarder's own and is
// not classified. The caller queues `rates.observe` when this says so.

export interface HistoryDeps {
  scope: TenantDb;
  ai: AiRuntime;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type HistoryOutcome =
  | { kind: 'skipped'; reason: 'not_found' | 'not_history' | 'already_processed' }
  | { kind: 'ignored'; reason: string }
  | { kind: 'read'; observe: boolean };

export type SenderKind = 'customer' | 'partner' | 'carrier' | 'unknown';

/** Who an address belongs to among the tenant's organizations (a free-mail domain never decides). */
export async function counterpartOf(
  scope: TenantDb,
  address: string | null,
  freeMailDomains: string[],
): Promise<{
  organizationId: string | null;
  contactId: string | null;
  kind: SenderKind;
  name: string | null;
}> {
  const domain = emailDomain(address);
  const found = await inboxRepo.findSender(scope, {
    email: address,
    domain,
    domainUsable: !isFreeMailDomain(domain, freeMailDomains),
  });
  const org = found.organizationId
    ? await organizationsRepo.getOrganization(scope, found.organizationId)
    : null;
  const kind: SenderKind =
    org?.kind === 'customer'
      ? 'customer'
      : org?.kind === 'carrier'
        ? 'carrier'
        : org?.kind === 'partner_agent' || org?.kind === 'supplier'
          ? 'partner'
          : 'unknown';
  return { ...found, kind, name: org?.name ?? null };
}

export async function processHistoryMessage(deps: HistoryDeps, messageId: string): Promise<HistoryOutcome> {
  const { scope } = deps;
  const m = await inboxRepo.getForProcessing(scope, messageId);
  if (!m) return { kind: 'skipped', reason: 'not_found' };
  if (reachesCrew(m.source)) return { kind: 'skipped', reason: 'not_history' };
  if (m.status !== 'new') return { kind: 'skipped', reason: 'already_processed' };
  const settings = coordinatorSettings(await tenantsRepo.crewSettings(scope, 'operations_coordinator'));
  const ignore = async (reason: string) => {
    await inboxRepo.applyProcessing(
      scope,
      m.id,
      { status: 'ignored', ignoredReason: reason, classification: 'other' },
      undefined,
      { onlyIfNew: true },
    );
    return { kind: 'ignored' as const, reason };
  };
  // The coordinator's own rules: Marsa's copies, bounces, auto-replies and newsletters are set aside.
  if (isSentByMarsa(m.headers)) return ignore('sent_by_marsa');
  if (isDeliveryFailure(m.fromAddress, m.subject)) return ignore('delivery_failure');
  if (isAutoReply(m.headers, m.subject)) return ignore('auto_reply');

  const outbound = m.direction === 'outbound';
  const party = await counterpartOf(
    scope,
    outbound ? (m.to[0] ?? null) : m.fromAddress,
    settings.freeMailDomains,
  );
  const names = m.attachments.map((a) => a.filename);
  const body = stripQuotedHistory(m.bodyText ?? '', { subject: m.subject });
  const text = `${m.subject ?? ''}\n${body}`;

  if (outbound) {
    const observe = observeCandidate({
      direction: 'outbound',
      classification: null,
      senderKind: party.kind,
      text,
      attachmentNames: names,
    });
    await inboxRepo.applyProcessing(
      scope,
      m.id,
      { status: 'processed', organizationId: party.organizationId, contactId: party.contactId },
      undefined,
      { onlyIfNew: true },
    );
    return { kind: 'read', observe };
  }

  const refs = extractReferences(`${text}\n${names.join('\n')}`, {
    tenantPrefix: (await tenantsRepo.getTenant(scope)).refPrefix,
    customPatterns: settings.extraRefPatterns,
  });
  if (isNewsletter(m.headers, refs.length)) return ignore('newsletter');
  const tenant = await tenantsRepo.getTenant(scope);
  const thresholds = aiThresholds((tenant.aiConfig as Record<string, unknown>).thresholds);
  const classified = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'operations_coordinator',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'message.classify',
    input: {
      channel: m.channel,
      mailboxPurpose: await tenantsRepo.mailboxPurpose(scope, m.mailboxId),
      from: { address: m.fromAddress, name: m.fromName },
      subject: m.subject,
      bodyText: truncateForAi(body).text,
      attachments: m.attachments.map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
      })),
      regexReferences: refs.map((r) => ({ kind: aiRefKind(r.kind), value: r.value })),
    },
    subject: { type: 'message', id: m.id },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
    memoryScope: { organizationId: party.organizationId },
    readOnly: true,
  });
  if (!classified.ok) {
    // A passing outage is retried by the job; an unusable answer leaves the email unsorted, still readable.
    if (classified.error.retryable) throw new Error(`message.classify: ${classified.error.message}`);
  }
  const sure = classified.ok && classified.confidence >= thresholds.classification;
  if (classified.ok && classified.data.isAutoReply && sure) return ignore('auto_reply');
  const classification = classified.ok && sure ? classified.data.classification : 'other';
  await inboxRepo.applyProcessing(
    scope,
    m.id,
    {
      status: 'processed',
      classification,
      classificationConfidence: classified.ok ? classified.confidence : null,
      language: classified.ok
        ? classified.data.language === 'mixed'
          ? 'mixed'
          : classified.data.language
        : null,
      summary: classified.ok ? classified.data.summary.slice(0, 300) : null,
      organizationId: party.organizationId,
      contactId: party.contactId,
      aiCallIds: classified.aiCallId ? [classified.aiCallId] : [],
    },
    undefined,
    { onlyIfNew: true },
  );
  return {
    kind: 'read',
    observe: observeCandidate({
      direction: 'inbound',
      classification,
      senderKind: party.kind,
      text,
      attachmentNames: names,
    }),
  };
}
