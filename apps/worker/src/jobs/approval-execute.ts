import {
  EXTERNAL_KINDS,
  outboundMessages,
  parsePayload,
  type MessageDraft,
} from '@marsa/core/approval-kinds';
import { approvalRecipients } from '@marsa/core/approvals';
import type { Clock } from '@marsa/core/clock';
import { CALLING_CODES, customerUpdateTemplate, withinSessionWindow } from '@marsa/core/concierge';
import type { ApprovalKind, Department } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { stillOwed } from '@marsa/core/collections';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString, localParts } from '@marsa/core/time';
import {
  approvalsRepo,
  forwardingRepo,
  chasesRepo,
  conciergeRepo,
  costControlRepo,
  creditRepo,
  filesRepo,
  forTenant,
  inboxRepo,
  messagesRepo,
  pricingRepo,
  quotesRepo,
  systemContext,
  tenantsRepo,
  usersRepo,
  type Db,
  type TenantDb,
} from '@marsa/db';
import {
  BillingInstructionExport,
  createAccountingAdapter,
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
import { postInvoices } from './post-invoices';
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
  env: OutboundEnv & { APP_NOW?: string | undefined };
  storage: FileStorage;
  notifier: Notifier;
  clock: Clock;
  log: Logger;
  retryLimit: number;
  /** Queues the approval's execution again later (an outbound limit held it, 02 §4.7). */
  requeue?: (approvalId: string, tenantId: string, startAfterSeconds: number) => Promise<void>;
  /** After a successful execution: a demo company's sent rate requests get their simulated replies (B259). */
  onExecuted?: (input: {
    tenantId: string;
    traceId: string;
    kind: string;
    subjectId: string | null;
    isDemo: boolean;
  }) => Promise<void>;
}

/** 02 §4.7: the tenant's send rate (emails an hour) and WhatsApp's hours for messages nobody asked for. */
export const EMAILS_PER_HOUR = 60;
const PROACTIVE_KINDS = ['send_chase', 'send_followup', 'send_payment_reminder'];

/** Seconds until 08:00 local when `now` is outside 08:00–20:00 there, else 0. */
export function secondsUntilWhatsAppHours(now: Date, timeZone: string): number {
  const p = localParts(now, timeZone);
  if (p.hour >= 8 && p.hour < 20) return 0;
  const minutesNow = p.hour * 60 + p.minute;
  const until = minutesNow < 8 * 60 ? 8 * 60 - minutesNow : 24 * 60 - minutesNow + 8 * 60;
  return until * 60;
}

async function attachmentsOf(scope: TenantDb, storage: FileStorage, draft: MessageDraft) {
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
  piece: Piece,
  context: {
    approvalId: string;
    seq: number;
    shipmentId: string | null;
    organizationId: string | null;
    /** A later attempt: the provider may already have the message (02 §4.5). */
    checkSent: boolean;
    /** The tenant's business clock (the demo runs on its anchor): the WhatsApp window is measured on it. */
    now: Date;
  },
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
      result: await adapters.email.send(email, key, { checkSent: context.checkSent }),
    };
  }
  if (!adapters.whatsapp)
    throw new PermanentFailure(adapters.missing.whatsapp ?? 'WhatsApp is not connected');
  // Free text only within 24 hours of the customer's last message; after that the approved template
  // carries the reply (02 §3.9 step 7), so an approval that waited overnight still goes out.
  const lastInbound = await conciergeRepo.lastInboundAt(scope, draft.to);
  // "Stop" means stop (02 §3.9): nothing goes to that number unless they have written again since.
  const tenant = await tenantsRepo.getTenant(scope);
  const optedOut = await conciergeRepo.optedOutAt(scope, draft.to, CALLING_CODES[tenant.country] ?? '971');
  if (optedOut && (!lastInbound || lastInbound <= optedOut))
    throw new PermanentFailure('The customer asked not to be messaged on WhatsApp');
  const open = withinSessionWindow(lastInbound, context.now);
  if (piece.kind !== 'whole') {
    // A template carries no file: documents wait until the customer writes again.
    if (!open)
      throw new PermanentFailure(
        'The 24-hour WhatsApp window has closed: documents can be sent once the customer writes again',
      );
    if (piece.kind === 'text')
      return {
        adapter: adapters.whatsapp.adapter,
        channel: 'whatsapp' as const,
        result: await adapters.whatsapp.sendText(draft.to, draft.body, key),
      };
    const attachment = draft.attachments[piece.index]!;
    const [document] = await attachmentsOf(scope, deps.storage, { ...draft, attachments: [attachment] });
    return {
      adapter: adapters.whatsapp.adapter,
      channel: 'whatsapp' as const,
      result: await adapters.whatsapp.sendDocument(
        draft.to,
        document!,
        piece.caption ? draft.body : null,
        key,
      ),
    };
  }
  if (!open) {
    const template = customerUpdateTemplate(tenant.name, draft.body, draft.language);
    return {
      adapter: adapters.whatsapp.adapter,
      channel: 'whatsapp' as const,
      result: await adapters.whatsapp.sendTemplate(
        draft.to,
        { name: template.name, language: template.language, params: template.params },
        template.rendered,
        key,
      ),
    };
  }
  return {
    adapter: adapters.whatsapp.adapter,
    channel: 'whatsapp' as const,
    result: await adapters.whatsapp.sendText(draft.to, draft.body, key),
  };
}

const CAPTION_MAX = 1024;

/** One send to the provider: a whole message, or one part of a WhatsApp message with documents. */
type Piece = { kind: 'whole' } | { kind: 'text' } | { kind: 'document'; index: number; caption: boolean };

/**
 * A WhatsApp draft with documents goes as one WhatsApp message per document, the text as the first
 * caption (or on its own when too long for one). Each part is its own outbound record, so a retry after
 * a failure sends only the parts that did not leave (the Cloud API cannot tell what it already has).
 */
function piecesOf(draft: MessageDraft): Piece[] {
  if (draft.channel !== 'whatsapp' || draft.attachments.length === 0) return [{ kind: 'whole' }];
  const separate = draft.body.length > CAPTION_MAX;
  return [
    ...(separate ? [{ kind: 'text' as const }] : []),
    ...draft.attachments.map((_, index) => ({
      kind: 'document' as const,
      index,
      caption: index === 0 && !separate,
    })),
  ];
}

export function approvalExecuteJob(deps: ExecuteDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data);
    const system = forTenant(deps.db, systemContext(data.tenantId, data.traceId));
    // Bookkeeping (claims, recovery) runs on real time; what users see (sent at) on the business clock,
    // the same one the decision used (a demo tenant runs behind real time, 09 §1.3).
    const businessNow = () => tenantsRepo.businessNow(system, deps.clock.now(), deps.env.APP_NOW);
    const approval = await approvalsRepo.claimForExecution(system, data.approvalId, deps.clock.now());
    if (!approval) {
      // Already executed, executing elsewhere, copied, rejected or cancelled: nothing to do.
      deps.log.info({ event: 'approval.execute.skipped', approvalId: data.approvalId });
      return;
    }
    // Audit rows are written as the crew member whose draft this was.
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, approval.crewRoleKey));
    try {
      // 04 §5: the crew member's mode at the moment of sending decides, not the one at approval.
      // Only what leaves the building depends on the mode; an internal decision (a link) always applies.
      const mode = EXTERNAL_KINDS.includes(approval.kind)
        ? await tenantsRepo.crewMode(scope, approval.crewRoleKey)
        : 'normal';
      if (mode === 'draft_only') {
        await approvalsRepo.markCopiedAtExecution(scope, approval.id, deps.clock.now());
        deps.log.info({ event: 'approval.execute.copied', approvalId: approval.id });
        if (approval.decisionNote === 'via WhatsApp' && approval.decidedBy) {
          await tellOwner(
            deps,
            scope,
            data,
            approval.decidedBy,
            'Nothing was sent: this crew member now works in draft-only mode. The draft is ready to copy in Marsa.',
          );
        }
        return;
      }
      if (mode === 'off') throw new PermanentFailure('This crew member is switched off: nothing was sent');
      // The operator's kill switch (02 §2.2): nothing external leaves this tenant while it is on.
      if (
        EXTERNAL_KINDS.includes(approval.kind) &&
        (await tenantsRepo.getRules(scope)).operator.outboundKillSwitch
      )
        throw new PermanentFailure('Outbound sending is stopped by the operator: nothing was sent');
      // Outbound limits (02 §4.7): held and queued again, never failed and never sent early.
      if (EXTERNAL_KINDS.includes(approval.kind) && deps.requeue) {
        const draft = approval.payload.message as { channel?: unknown } | undefined;
        let wait = 0;
        let reason = '';
        if (draft?.channel === 'email') {
          const sent = await messagesRepo.outboundEmailsSince(
            scope,
            new Date(deps.clock.now().getTime() - 3_600_000),
          );
          if (sent >= EMAILS_PER_HOUR) {
            wait = 300;
            reason = `Waiting: ${EMAILS_PER_HOUR} emails went out in the last hour (the send rate protects your mailbox)`;
          }
        }
        if (draft?.channel === 'whatsapp' && PROACTIVE_KINDS.includes(approval.kind)) {
          const tenant = await tenantsRepo.getTenant(scope);
          const until = secondsUntilWhatsAppHours(await businessNow(), tenant.timezone);
          if (until > 0) {
            wait = until;
            reason = 'Waiting for 08:00: WhatsApp messages nobody asked for go out between 08:00 and 20:00';
          }
        }
        if (wait > 0) {
          await approvalsRepo.holdExecution(scope, approval.id, reason, deps.clock.now());
          await deps.requeue(approval.id, data.tenantId, wait);
          deps.log.info({ event: 'approval.execute.held', approvalId: approval.id, wait });
          return;
        }
      }
      if (approval.kind === 'send_chase') {
        // Approved earlier and held, or approved by policy: the documents may have come meanwhile.
        const ids = [
          approval.payload.requirementId,
          ...(Array.isArray(approval.payload.alsoRequirementIds) ? approval.payload.alsoRequirementIds : []),
        ].filter((i): i is string => typeof i === 'string');
        if (ids.length > 0 && (await chasesRepo.stillMissing(scope, ids)) === 0) {
          const note = 'documents received or not needed';
          await approvalsRepo.cancelAtExecution(scope, approval.id, note, await businessNow());
          deps.log.info({ event: 'approval.execute.cancelled', approvalId: approval.id, note });
          return;
        }
      }
      if (approval.kind === 'send_payment_reminder') {
        const note = await reminderObsolete(scope, deps, approval.payload, approval.evidence);
        if (note) {
          await approvalsRepo.cancelAtExecution(scope, approval.id, note, await businessNow());
          deps.log.info({ event: 'approval.execute.cancelled', approvalId: approval.id, note });
          return;
        }
      }
      let result: Record<string, unknown>;
      let summary: string;
      let leftForHand = false;
      if (approval.kind === 'link_message') {
        const chosen = approval.payload.chosenShipmentId;
        const messageId = approval.payload.messageId;
        if (typeof chosen !== 'string' || typeof messageId !== 'string' || !approval.decidedBy) {
          throw new PermanentFailure('Pick the shipment this email belongs to');
        }
        // The approver's choice is a manual link: timeline event and memory example (02 §3.1).
        const linked = await inboxRepo.linkManually(scope, {
          messageId,
          shipmentId: chosen,
          userId: approval.decidedBy,
          now: await businessNow(),
        });
        if (!linked) throw new PermanentFailure('The email or the shipment no longer exists');
        result = { linked: chosen };
        summary = `Linked the email as approved in “${approval.title}”`;
      } else if (approval.kind === 'import_rate_sheet') {
        // B281: internal only; the rows are exactly those shown in the approval (read by code or checked
        // against the sheet's own text). Pricing uses them from the next request on.
        const parsed = parsePayload('import_rate_sheet', approval.payload);
        if (!parsed.ok) throw new PermanentFailure('The rate sheet in this approval is not valid any more');
        const done = await pricingRepo.importEmailedSheets(scope, {
          fileId: parsed.payload.fileId,
          uploadedBy: approval.decidedBy ?? null,
          sheets: parsed.payload.sheets,
        });
        result = { sheetIds: done.sheetIds, rates: done.rates, already: done.already };
        summary = done.already
          ? `${parsed.payload.filename} was already imported`
          : `Imported ${done.rates} rates from ${parsed.payload.filename}`;
      } else if (approval.kind === 'post_supplier_invoice') {
        const parsed = parsePayload('post_supplier_invoice', approval.payload);
        if (!parsed.ok) throw new PermanentFailure('The approved invoices are not valid any more');
        const tenant = await tenantsRepo.getTenant(scope);
        const accounting = await createAccountingAdapter({
          scope,
          isDemo: tenant.isDemo,
          env: deps.env,
          storage: deps.storage,
          now: () => deps.clock.now(),
        });
        if (!accounting.adapter)
          throw new PermanentFailure(accounting.missing ?? 'No accounting system is connected');
        const done = await postInvoices({
          scope,
          storage: deps.storage,
          adapter: accounting.adapter,
          approvalId: approval.id,
          payload: parsed.payload,
          requireMappings: accounting.adapter.adapter === 'accounting/zoho',
          chargeCodes: (await tenantsRepo.getRules(scope)).invoices.chargeCodes,
          now: businessNow,
          log: deps.log,
        });
        result = { posted: done.posted, adapter: accounting.adapter.adapter };
        summary = `Posted ${done.posted.length} invoice${done.posted.length === 1 ? '' : 's'} to ${accounting.adapter.label}`;
      } else if (approval.kind === 'bill_unbilled_cost') {
        const parsed = parsePayload('bill_unbilled_cost', approval.payload);
        if (!parsed.ok) throw new PermanentFailure('The approved billing is not valid any more');
        const p = parsed.payload;
        const context = await costControlRepo.billingContext(scope, {
          shipmentId: p.shipmentId,
          customerInvoiceId: p.customerInvoiceId,
        });
        if (!context) throw new PermanentFailure('The shipment no longer exists');
        const tenant = await tenantsRepo.getTenant(scope);
        const at = await businessNow();
        const written = await new BillingInstructionExport(deps.storage, scope.tenantId, () => at).append({
          reference: approval.idempotencyKey,
          date: localDateString(at, tenant.timezone),
          customer: context.customerName ?? '',
          shipmentRef: context.shipmentRef,
          customerInvoiceNumber: context.customerInvoiceNumber,
          chargeCode: p.chargeCode,
          description: p.description,
          amountMinor: p.amountMinor,
          currency: p.currency,
          approvedBy: approval.decidedBy
            ? ((await usersRepo.getUser(scope, approval.decidedBy))?.name ?? null)
            : null,
        });
        if (!written.ok)
          throw written.error.retryable
            ? new Error(written.error.message)
            : new PermanentFailure(written.error.message);
        // A task for accounts: add the line to the customer's invoice (02 §3.10 step 4).
        const rules = await tenantsRepo.getRules(scope);
        const finance = rules.escalation.financeUserId;
        const amount = formatMoney(p.amountMinor, p.currency);
        if (finance) {
          await deps.notifier
            .notify({
              tenantId: scope.tenantId,
              recipients: [{ userId: finance }],
              channels: ['in_app'],
              kind: 'system',
              title: `Add ${amount} of ${p.description.toLowerCase()} to ${context.customerInvoiceNumber ?? 'the invoice'} (${context.shipmentRef})`,
              body: "Approved by the team; it is in this month's customer billing export.",
              link: `/app/shipments/${context.shipmentRef}`,
              traceId: data.traceId,
            })
            .catch((error: unknown) => deps.log.warn({ event: 'billing.notify_failed', err: error }));
        }
        result = { billingInstruction: written.value.postingRef };
        summary = `Billing of ${amount} for ${context.shipmentRef} added to the customer billing export`;
      } else if (
        approval.kind === 'resolve_mismatch' &&
        outboundMessages(approval.kind, approval.payload).length === 0
      ) {
        // Accepted as correct (accept_as_is): nothing leaves; the effects mark the checks resolved.
        result = { accepted: true };
        summary = `Resolved “${approval.title}” without a message`;
      } else {
        const parsed = parsePayload(approval.kind, approval.payload);
        if (!parsed.ok) throw new PermanentFailure('The approved draft is not valid any more');
        const drafts = outboundMessages(approval.kind, approval.payload);
        if (drafts.length === 0)
          throw new PermanentFailure(`“${approval.kind}” approvals cannot be executed yet`);
        const tenant = await tenantsRepo.getTenant(scope);
        const offsetMs = (await businessNow()).getTime() - deps.clock.now().getTime();
        const adapters = await createOutboundAdapters({
          scope,
          isDemo: tenant.isDemo,
          env: deps.env,
          now: () => new Date(deps.clock.now().getTime() + offsetMs),
        });
        const done = new Set((await approvalsRepo.sentMessages(scope, approval.id)).map((m) => m.seq));
        // B102: a tenant on email forwarding has no mailbox Marsa may send from. Its emails are never
        // given to an email adapter: a person sends them from their own mailbox.
        const emailByHand =
          drafts.some((d) => d.channel === 'email') && (await forwardingRepo.isForwardingOnly(scope));
        let sent = 0;
        const parts = drafts.flatMap((draft) => piecesOf(draft).map((piece) => ({ draft, piece })));
        for (const [seq, { draft, piece }] of parts.entries()) {
          if (done.has(seq)) continue;
          if (emailByHand && draft.channel === 'email') {
            leftForHand = true;
            continue;
          }
          const outcome = await sendOne(scope, deps, adapters, draft, piece, {
            approvalId: approval.id,
            seq,
            shipmentId: approval.shipmentId,
            organizationId: approval.organizationId,
            checkSent: approval.attempts > 1,
            now: await businessNow(),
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
            sentAt: await businessNow(),
          });
          sent++;
        }
        result = { sent: drafts.length, parts: parts.length, sentThisAttempt: sent };
        // A conversation a person had to answer is now in their hands (02 §3.9 step 6).
        // A reply a policy sent was nobody's to take over: the assistant keeps the conversation.
        if (!approval.decisionNote?.startsWith('policy:'))
          for (const draft of drafts)
            if (draft.channel === 'whatsapp' && approval.crewRoleKey === 'customer_service_officer')
              await conciergeRepo.markHandedOver(scope, draft.to);
        summary = `Sent “${approval.title}”`;
      }
      if (leftForHand) {
        await approvalsRepo.markReadyForHandSend(scope, approval.id, await businessNow());
        deps.log.info({ event: 'approval.execute.hand_send', approvalId: approval.id });
        return;
      }
      await approvalsRepo.markExecuted(scope, approval.id, result, await businessNow(), summary);
      if (deps.onExecuted) {
        const tenant = await tenantsRepo.getTenant(scope);
        await deps.onExecuted({
          tenantId: data.tenantId,
          traceId: data.traceId,
          kind: approval.kind,
          subjectId: approval.subjectId,
          isDemo: tenant.isDemo,
        });
      }
      if (approval.decisionNote === 'via WhatsApp' && approval.decidedBy) {
        await tellOwner(
          deps,
          scope,
          data,
          approval.decidedBy,
          await doneText(scope, approval, await businessNow()),
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const final = error instanceof PermanentFailure || job.retryCount >= deps.retryLimit;
      await approvalsRepo.markExecutionFailed(scope, approval.id, message, final, deps.clock.now());
      // A policy send has nobody who approved it: the people who could have decided it hear instead.
      const failedFor = approval.decidedBy
        ? [approval.decidedBy]
        : approval.decisionNote?.startsWith('policy:')
          ? await decidersOf(scope, approval)
          : [];
      if (final && failedFor.length > 0) {
        try {
          await deps.notifier.notify({
            tenantId: data.tenantId,
            recipients: failedFor.map((userId) => ({ userId })),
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
      if (final && approval.decisionNote === 'via WhatsApp' && approval.decidedBy) {
        await tellOwner(
          deps,
          scope,
          data,
          approval.decidedBy,
          `I couldn't send it: ${message} It's still waiting in Marsa.`,
        );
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

/**
 * A payment reminder's re-check at sending (02 §3.11 step 5, D10): balances are refreshed from the
 * accounting system first; a reminder whose invoices were paid, disputed or changed since it was drafted
 * is not sent (the next scan drafts one for what is still owed). The reason, or null to send.
 */
async function reminderObsolete(
  scope: TenantDb,
  deps: ExecuteDeps,
  payload: Record<string, unknown>,
  evidence: Record<string, unknown>,
): Promise<string | null> {
  const parsed = parsePayload('send_payment_reminder', payload);
  if (!parsed.ok) throw new PermanentFailure('The approved reminder is not valid any more');
  const ids = parsed.payload.invoiceIds;
  const tenant = await tenantsRepo.getTenant(scope);
  const accounting = await createAccountingAdapter({
    scope,
    isDemo: tenant.isDemo,
    env: deps.env,
    storage: deps.storage,
    now: () => deps.clock.now(),
  });
  const before = await creditRepo.invoicesByIds(scope, ids);
  if (accounting.adapter) {
    const balances = await accounting.adapter.invoiceBalances(before.map((i) => i.number));
    // Without a fresh balance the reminder is not sent on a guess: the queue tries again.
    if (!balances.ok) throw new Error(`The balance could not be checked: ${balances.error.message}`);
    if (balances.value) await creditRepo.applyBalances(scope, balances.value, deps.clock.now());
  }
  const current = await creditRepo.invoicesByIds(scope, ids);
  if (!stillOwed(ids, current)) {
    const paidAt = current.reduce<Date | null>((m, i) => (!m || i.updatedAt > m ? i.updatedAt : m), null);
    return `Paid on ${paidAt ? shortDate(paidAt, tenant.timezone) : 'an earlier day'} — reminder not sent`;
  }
  const disputed = current.filter((i) => i.status === 'disputed').map((i) => i.number);
  if (disputed.length) return `${disputed.join(', ')} disputed by the customer — reminder not sent`;
  // What the reminder says each invoice owes, as drafted.
  const drafted = new Map(
    (Array.isArray(evidence.invoices) ? (evidence.invoices as Array<Record<string, unknown>>) : []).map(
      (i) => [String(i.number), Number(i.balanceMinor)] as const,
    ),
  );
  const changed = current.some(
    (i) => i.balanceMinor === 0 || (drafted.has(i.number) && drafted.get(i.number) !== i.balanceMinor),
  );
  return changed ? 'The balance changed since the reminder was drafted — a new one will be drafted' : null;
}

/**
 * D6: the owner who approved on WhatsApp hears the outcome there, once it really happened ("Done. Quote
 * Q-1194 was sent to Hassan Al Majid at 07:42, from quotes@kanzaracargo.ae."). Internal send (D4).
 */
async function tellOwner(
  deps: ExecuteDeps,
  scope: TenantDb,
  data: { tenantId: string; traceId: string },
  userId: string,
  text: string,
): Promise<void> {
  try {
    await deps.notifier.notify({
      tenantId: data.tenantId,
      recipients: [{ userId }],
      channels: ['whatsapp'],
      kind: 'system',
      title: 'Marsa',
      body: text,
      whatsapp: { text, key: `executed:${data.traceId}:${scope.tenantId}:${text.slice(0, 12)}` },
      traceId: data.traceId,
    });
  } catch (error) {
    deps.log.warn({ event: 'approval.execute.owner_reply_failed', err: error });
  }
}

async function doneText(
  scope: TenantDb,
  approval: { kind: string; title: string; summary: string | null; payload: Record<string, unknown> },
  at: Date,
): Promise<string> {
  const tz = (await tenantsRepo.getTenant(scope)).timezone;
  const message = approval.payload.message as
    | { to?: Array<{ email: string; name: string | null }> | string; fromMailboxId?: string | null }
    | undefined;
  const to = Array.isArray(message?.to) ? (message.to[0]?.name ?? message.to[0]?.email) : message?.to;
  const from = message?.fromMailboxId
    ? await messagesRepo.mailboxAddress(scope, message.fromMailboxId)
    : null;
  const when = `at ${clockTime(at, tz)}${from ? `, from ${from}` : ''}`;
  if (approval.kind === 'send_quote' && typeof approval.payload.quoteId === 'string') {
    const quote = await quotesRepo.getQuoteDetail(scope, approval.payload.quoteId);
    return `Done. Quote${quote ? ` ${quote.number}` : ''} was sent to ${to ?? quote?.customerName ?? 'the customer'} ${when}.`;
  }
  if (approval.kind === 'post_supplier_invoice') return `Done. “${approval.title}” was posted ${when}.`;
  return `Done. “${approval.title}” was sent${to ? ` to ${to}` : ''} ${when}.`;
}

/** Who may decide an approval like this one (its department, its amount), for a policy send that failed. */
async function decidersOf(
  scope: TenantDb,
  approval: { kind: ApprovalKind; amountMinor: number | null; assignedDepartment: Department | null },
): Promise<string[]> {
  const [team, rules] = await Promise.all([usersRepo.listUsers(scope), tenantsRepo.getRules(scope)]);
  return approvalRecipients(
    team.filter((u) => u.role !== 'operator').map((u) => ({ ...u, role: u.role })),
    {
      kind: approval.kind,
      amountMinor: approval.amountMinor,
      belowMarginFloor: false,
      department: approval.assignedDepartment,
    },
    rules,
  );
}
