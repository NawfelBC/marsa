import { outboundMessages, type MessageDraft } from '@marsa/core/approval-kinds';
import type { Clock } from '@marsa/core/clock';
import {
  approvalsRepo,
  filesRepo,
  forTenant,
  messagesRepo,
  systemContext,
  tenantsRepo,
  type Db,
  type TenantDb,
} from '@marsa/db';
import {
  createOutboundAdapters,
  type FileStorage,
  type Notifier,
  type OutboundAdapters,
  type OutboundEmail,
  type OutboundEnv,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// approval.execute (04 §5, 02 §2.5.3): the only code that sends or posts anything outside the tenant
// (D4). It claims the approval under a row lock, sends each message once (outbound_messages keyed by
// approval and position), and records the outcome. Failures retry with backoff; after the last attempt,
// or at once for errors a retry cannot fix, the approval is left failed with a Retry button for users,
// an in-app notification to the person who approved it, and an operator alert.

export const EXECUTE_JOB = 'approval.execute' satisfies JobName;

const Payload = z.object({ approvalId: z.uuid(), tenantId: z.uuid(), traceId: z.string() });

/** An error a retry cannot fix (no mailbox connected, an invalid recipient, an unsupported kind). */
export class PermanentFailure extends Error {}

export interface ExecuteDeps {
  db: Db;
  env: OutboundEnv;
  storage: FileStorage;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  retryLimit: number;
}

async function attachmentsOf(
  scope: TenantDb,
  storage: FileStorage,
  draft: Extract<MessageDraft, { channel: 'email' }>,
) {
  const out: OutboundEmail['attachments'] = [];
  for (const a of draft.attachments) {
    const file = await filesRepo.getFile(scope, a.fileId);
    const stored = file ? await storage.get(file.storageKey) : null;
    if (!file || !stored) throw new PermanentFailure(`The attachment ${a.filename} is no longer stored`);
    out.push({ filename: a.filename, contentType: stored.contentType, bytes: stored.bytes });
  }
  return out;
}

async function sendOne(
  scope: TenantDb,
  deps: ExecuteDeps,
  adapters: OutboundAdapters,
  draft: MessageDraft,
  context: { approvalId: string; seq: number; shipmentId: string | null; organizationId: string | null },
) {
  const key = `${context.approvalId}:${context.seq}`;
  if (draft.channel === 'email') {
    if (!adapters.email) throw new PermanentFailure(adapters.missing.email ?? 'No mailbox is connected');
    const email: OutboundEmail = {
      fromAddress: await messagesRepo.mailboxAddress(scope, draft.fromMailboxId),
      to: draft.to.map((r) => ({ email: r.email, name: r.name })),
      cc: draft.cc.map((r) => ({ email: r.email, name: r.name })),
      subject: draft.subject,
      body: draft.body,
      replyToExternalId: await messagesRepo.externalIdOf(scope, draft.inReplyToMessageId),
      attachments: await attachmentsOf(scope, deps.storage, draft),
      shipmentId: context.shipmentId,
      organizationId: context.organizationId,
    };
    return {
      adapter: adapters.email.adapter,
      channel: 'email' as const,
      result: await adapters.email.send(email, key),
    };
  }
  if (!adapters.whatsapp)
    throw new PermanentFailure(adapters.missing.whatsapp ?? 'WhatsApp is not connected');
  return {
    adapter: adapters.whatsapp.adapter,
    channel: 'whatsapp' as const,
    result: await adapters.whatsapp.sendText(draft.to, draft.body, key),
  };
}

export function approvalExecuteJob(deps: ExecuteDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const now = deps.clock.now();
    const system = forTenant(deps.db, systemContext(data.tenantId, data.traceId));
    const approval = await approvalsRepo.claimForExecution(system, data.approvalId, now);
    if (!approval) {
      // Already executed, executing elsewhere, copied, rejected or cancelled: nothing to do.
      deps.log.info({ event: 'approval.execute.skipped', approvalId: data.approvalId });
      return;
    }
    // Audit rows are written as the crew member whose draft this was.
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, approval.crewRoleKey));
    try {
      let result: Record<string, unknown>;
      let summary: string;
      if (approval.kind === 'link_message') {
        const chosen = approval.payload.chosenShipmentId;
        const messageId = approval.payload.messageId;
        if (typeof chosen !== 'string' || typeof messageId !== 'string') {
          throw new PermanentFailure('Pick the shipment this email belongs to');
        }
        if (!(await messagesRepo.linkMessageToShipment(scope, messageId, chosen))) {
          throw new PermanentFailure('The email no longer exists');
        }
        result = { linked: chosen };
        summary = `Linked the email as approved in “${approval.title}”`;
      } else {
        const drafts = outboundMessages(approval.kind, approval.payload);
        if (drafts.length === 0)
          throw new PermanentFailure(`“${approval.kind}” approvals cannot be executed yet`);
        const tenant = await tenantsRepo.getTenant(scope);
        const adapters = await createOutboundAdapters({
          scope,
          isDemo: tenant.isDemo,
          env: deps.env,
          now: () => deps.clock.now(),
        });
        const done = new Set((await approvalsRepo.sentMessages(scope, approval.id)).map((m) => m.seq));
        let sent = 0;
        for (const [seq, draft] of drafts.entries()) {
          if (done.has(seq)) continue;
          const outcome = await sendOne(scope, deps, adapters, draft, {
            approvalId: approval.id,
            seq,
            shipmentId: approval.shipmentId,
            organizationId: approval.organizationId,
          });
          if (!outcome.result.ok) {
            await approvalsRepo.recordOutbound(scope, {
              approvalId: approval.id,
              seq,
              channel: outcome.channel,
              adapter: outcome.adapter,
              externalId: null,
              status: 'failed',
              error: outcome.result.error.message,
              sentAt: null,
            });
            const message = outcome.result.error.message;
            throw outcome.result.error.retryable ? new Error(message) : new PermanentFailure(message);
          }
          await approvalsRepo.recordOutbound(scope, {
            approvalId: approval.id,
            seq,
            channel: outcome.channel,
            adapter: outcome.adapter,
            externalId: outcome.result.value.externalId,
            messageId: outcome.result.value.messageId,
            status: 'sent',
            sentAt: deps.clock.now(),
          });
          sent++;
        }
        result = { sent: drafts.length, sentThisAttempt: sent };
        summary = `Sent “${approval.title}”`;
      }
      await approvalsRepo.markExecuted(scope, approval.id, result, deps.clock.now(), summary);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const final = error instanceof PermanentFailure || job.retryCount >= deps.retryLimit;
      await approvalsRepo.markExecutionFailed(scope, approval.id, message, final, deps.clock.now());
      if (final && approval.decidedBy) {
        try {
          await deps.notifier.notify({
            tenantId: data.tenantId,
            recipients: [{ userId: approval.decidedBy }],
            channels: ['in_app'],
            kind: 'approval_failed',
            title: `“${approval.title}” could not be sent`,
            body: message,
            link: `/app/approvals/${approval.id}`,
            traceId: data.traceId,
          });
        } catch (notifyError) {
          deps.log.warn({ event: 'approval.execute.notify_failed', err: notifyError });
        }
      }
      // A permanent failure is final: rethrowing would only make the queue retry a closed approval.
      if (error instanceof PermanentFailure) {
        deps.log.error({ event: 'approval.execute.failed', approvalId: approval.id, err: error });
        return;
      }
      throw error;
    }
  };
}
