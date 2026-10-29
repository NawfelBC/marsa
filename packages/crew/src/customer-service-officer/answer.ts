import { callAi, type AiRuntime, type PromptInput } from '@marsa/ai';
import {
  CALLING_CODES,
  conciergeRoute,
  decideCopies,
  isOptOut,
  outsideOfficeHours,
  readyToAnswer,
  requestedCopies,
} from '@marsa/core/concierge';
import { displayOrganizationName } from '@marsa/core/names';
import { extractReferences } from '@marsa/core/ref-extract';
import { policyOn, type PolicyKey, type Rules } from '@marsa/core/rules';
import {
  conciergeRepo,
  trackingRepo,
  inboxRepo,
  messagesRepo,
  salesRepo,
  tenantsRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { quoteNumbersIn } from '../sales-coordinator/replies';
import { proposeApproval } from '../shared/propose';
import { copyReply, mediaReply } from './copies';
import { shipmentFacts, statusReply } from './facts';

// The Customer Service Officer on WhatsApp (02 §3.9): the sender is identified by number, a burst of
// messages is answered once, the AI understands and words (`concierge.reply`) from facts code built from
// the sender's own shipments only, and code decides who answers. Every reply is a `send_whatsapp`
// approval (D7); only when the operator unlocked the status policy does a status answer about one of a
// verified contact's own shipments go out by itself, in code's words. A person takes over complaints,
// requests for a person, unknown numbers asking about shipments and anything out of scope. "Stop" stops.

export interface ConciergeDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  /** The wall clock: the 20 s of quiet is measured on it (the demo's business clock can be pinned). */
  wallNow?: Date;
  timeZone: string;
  companyName: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
  /** Queues the Pricing Officer for a price request. */
  send?: (job: 'quote.price' | 'quotes.reply_received', payload: Record<string, unknown>) => Promise<void>;
  /** Queues the executor for a reply a policy approved (see proposeApproval). */
  execute?: (approvalId: string) => Promise<void>;
}

export type ConciergeOutcome =
  | { kind: 'not_found' | 'not_latest' | 'opted_out' | 'unreadable' | 'ignored' }
  /** Answer again after this many seconds (the burst is still going). */
  | { kind: 'too_soon'; waitSeconds: number }
  | { kind: 'drafted' | 'pricing' | 'handover'; approvalId: string; reason: string | null };

export async function answerWhatsApp(
  deps: ConciergeDeps,
  input: { messageId: string },
): Promise<ConciergeOutcome> {
  const { scope, rules, now } = deps;
  const message = await inboxRepo.getForProcessing(scope, input.messageId);
  if (!message || message.channel !== 'whatsapp' || message.direction !== 'inbound' || !message.fromAddress)
    return { kind: 'not_found' };
  const phone = message.fromAddress;
  const pending = await conciergeRepo.unanswered(scope, phone);
  const latest = pending.at(-1);
  // The job of the last message in a burst answers them all (02 §3.9: 20 seconds of quiet).
  if (!latest || latest.id !== message.id) return { kind: 'not_latest' };
  const quietFrom = deps.wallNow ? latest.createdAt : (latest.at ?? now);
  const clockNow = deps.wallNow ?? now;
  if (!readyToAnswer(quietFrom, clockNow))
    return {
      kind: 'too_soon',
      waitSeconds: Math.max(1, Math.ceil((quietFrom.getTime() + 20_000 - clockNow.getTime()) / 1000)),
    };
  const tenant = await tenantsRepo.getTenant(scope);
  const callingCode = CALLING_CODES[tenant.country] ?? '971';
  const sender = await conciergeRepo.senderByPhone(scope, phone, callingCode);
  const text = pending
    .map((m) => m.text ?? '')
    .filter(Boolean)
    .join('\n');
  if (isOptOut(message.bodyText ?? '')) {
    const withdrawn = await conciergeRepo.optOut(scope, phone, now, callingCode);
    await conciergeRepo.setConversationState(
      scope,
      pending.map((m) => m.id),
      'closed',
    );
    await writeAudit(scope, {
      action: 'whatsapp.opted_out',
      summary: `${sender?.contactName ?? phone} asked not to be messaged${withdrawn ? ` (${withdrawn} waiting ${withdrawn === 1 ? 'reply' : 'replies'} withdrawn)` : ''}`,
      subjectType: 'message',
      subjectId: message.id,
    });
    return { kind: 'opted_out' };
  }

  if (sender)
    await conciergeRepo.linkSender(
      scope,
      pending.map((m) => m.id),
      sender,
    );
  const shipments = sender ? await conciergeRepo.partyShipments(scope, sender.organizationId) : [];
  const tracked = await trackingRepo.milestonesFor(
    scope,
    shipments.map((s) => s.id),
  );
  const facts = (s: (typeof shipments)[number]) =>
    shipmentFacts(s, language, deps.timeZone, {
      milestones: tracked.get(s.id) ?? [],
      now,
      rules: rules.tracking,
    });
  const language = sender?.preferredLanguage === 'ar' || /[؀-ۿ]/.test(text) ? 'ar' : 'en';
  // Outside office hours a person answers in the morning, unless the tenant takes handovers at any hour
  // (concierge.officeHoursOnlyHandover off): then "shortly" is true at night too.
  const outside =
    rules.concierge.officeHoursOnlyHandover &&
    outsideOfficeHours(now, {
      timeZone: deps.timeZone,
      workingDays: rules.general.workingDays,
      publicHolidays: rules.general.publicHolidays,
      workdayStart: rules.general.workdayStart,
      workdayEnd: rules.general.workdayEnd,
    });
  // What was said before this burst, for context (the burst itself is the message).
  const waiting = new Set(pending.map((m) => m.id));
  const conversation = (await messagesRepo.whatsappThread(scope, phone, 30))
    .filter((l) => !waiting.has(l.id))
    .slice(-10)
    .map((l) => ({
      from: l.direction === 'inbound' ? ('customer' as const) : ('us' as const),
      text: l.text.slice(0, 500),
    }));
  const media = await conciergeRepo.filesOfMessages(
    scope,
    pending.map((m) => m.id),
  );
  const papers = media.filter((f) => !f.mimeType.startsWith('audio/')).length;
  // Photos and documents went to the Documentation Officer on arrival; a message of files alone is
  // answered in code's words (02 §3.9 edge cases), with no AI call.
  if (!text.trim() && media.length > 0) {
    // A voice note is not listened to in v1 (09 §1.7: unsupported → a person), with the "please type"
    // draft ready for them.
    const route =
      papers > 0
        ? { route: 'draft' as const, reason: null, aiWords: false }
        : { route: 'handover' as const, reason: 'A voice note: not listened to yet', aiWords: false };
    return draftReply(deps, {
      message,
      pending,
      sender,
      phone,
      language,
      decision: route,
      reply: mediaReply(papers > 0 ? 'papers' : 'voice', language),
      attachments: [],
      read: null,
      ownRefs: shipments.map((s) => s.ref),
    });
  }
  const aiInput: PromptInput<'concierge.reply'> = {
    customer: {
      name: sender ? displayOrganizationName(sender.organizationName) : null,
      contactName: sender?.contactName ?? null,
      language: sender ? language : null,
      verified: sender !== null,
    },
    message:
      text.slice(0, 2_000) +
      (media.length > 0
        ? `\n[The customer also sent ${media.length} ${papers > 0 ? 'file(s)' : 'voice note(s)'}]`
        : ''),
    recentConversation: conversation,
    customerShipments: shipments.map(facts),
    faq: rules.concierge.faq,
    instantPriceLanes: [],
    outsideOfficeHours: outside,
    handoverContact: null,
  };
  const read = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'customer_service_officer',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'concierge.reply',
    input: aiInput,
    subject: { type: 'message', id: message.id },
    memoryScope: { organizationId: sender?.organizationId ?? null },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  if (!read.ok && read.error.retryable) throw new Error(`concierge.reply: ${read.error.message}`);
  // Every shipment the sender's organisation may hear about, open or closed: the authorisation check.
  const allowed = sender ? await conciergeRepo.partyShipmentRefs(scope, sender.organizationId) : [];
  const ownRefs = allowed.map((s) => s.ref);
  // Who hears about a handover when nobody is set in the rules: the named (or open) shipment's owner.
  const assigneesOf = () => {
    const keys = new Set(named.map(refKey));
    const picked = allowed.filter((s) => keys.has(refKey(s.ref)));
    const pool = picked.length
      ? picked
      : allowed.filter((s) => s.stage !== 'closed' && s.stage !== 'cancelled');
    return [...new Set(pool.map((s) => s.assignedUserId).filter((u): u is string => Boolean(u)))];
  };
  // The shipments named are code's reading of the message as well as the model's: a ref the model left
  // out of its list still counts (someone else's shipment is never answered in the model's words).
  const named = [
    ...(read.ok ? read.data.referencedShipmentRefs : []),
    ...extractReferences(text, { tenantPrefix: tenant.refPrefix })
      .filter((c) => c.kind === 'shipment_ref')
      .map((c) => c.value),
  ];
  let decision = read.ok
    ? conciergeRoute({
        intent: read.data.intent,
        confidence: read.confidence ?? read.data.confidence,
        aiHandover: read.data.needsHandover,
        verified: sender !== null,
        referencedRefs: [...new Set(named.map(refKey))],
        ownRefs: ownRefs.map(refKey),
      })
    : { route: 'handover' as const, reason: 'The assistant could not read the message', aiWords: false };
  // An answer to a quote on WhatsApp ("go ahead with option B"): the Sales Coordinator reads it too
  // (02 §3.8 edge case), while the chat goes to a person as a booking would.
  if (read.ok && sender && (read.data.intent === 'booking_request' || quoteNumbersIn(text).length > 0)) {
    const answered = await salesRepo.quoteForReply(scope, {
      threadId: null,
      organizationId: sender.organizationId,
      numbers: quoteNumbersIn(text),
      recentSince: new Date(now.getTime() - 14 * 86_400_000),
    });
    if (answered && deps.send) {
      await deps.send('quotes.reply_received', { messageId: message.id });
      if (decision.route === 'pricing')
        decision = { route: 'handover', reason: `Answer to ${answered.number}`, aiWords: false };
    }
  }
  // Spam or abuse: after 3 off-topic chats in a day the assistant stops answering, and says so once.
  if (read.ok && read.data.intent === 'other') {
    const before = await conciergeRepo.offTopicSince(
      scope,
      phone,
      new Date(now.getTime() - 24 * 3_600_000),
      callingCode,
    );
    if (before >= 3) {
      await conciergeRepo.setConversationState(
        scope,
        pending.map((m) => m.id),
        'closed',
      );
      if (before === 3)
        await tellStaff(
          deps,
          assigneesOf(),
          `${phone} keeps writing off-topic: no more replies today`,
          message,
          null,
        );
      await writeAudit(scope, {
        action: 'whatsapp.ignored',
        summary: `Customer Service Officer stopped answering ${phone}: off-topic messages`,
        subjectType: 'message',
        subjectId: message.id,
      });
      return { kind: 'ignored' };
    }
  }
  const holding =
    language === 'ar'
      ? `شكراً لرسالتكم. سيتواصل معكم أحد زملائنا${outside ? ' صباحاً' : ' قريباً'}.`
      : `Thank you for your message. A colleague will get back to you${outside ? ' in the morning' : ' shortly'}.`;
  // A handover decided by code (an unknown number, someone else's shipment) gets the code's holding
  // message, never the model's words.
  let reply = read.ok && decision.aiWords ? read.data.reply : holding;
  let attachments: Array<{ fileId: string; filename: string }> = [];
  // Copies (02 §3.9 step 3): which shipment and which papers are code's call, and so are the words.
  // Without a clear shipment or document the model's reply asks, or says a colleague sends it.
  if (read.ok && read.data.intent === 'document_copy' && decision.route === 'draft') {
    const mine = [...new Set(named.map(refKey))].filter((r) => ownRefs.some((o) => refKey(o) === r));
    const target =
      mine.length === 1
        ? allowed.find((s) => refKey(s.ref) === mine[0])
        : mine.length === 0 && shipments.length === 1
          ? allowed.find((s) => s.id === shipments[0]!.id)
          : undefined;
    const wanted = requestedCopies(text);
    if (!target || wanted.length === 0) {
      // Which paper, or which shipment, is not clear to code: a person sends it (nobody else would).
      decision = { route: 'handover', reason: 'Asked for a document copy: a person picks it', aiWords: true };
    } else {
      const copies = decideCopies(wanted, await conciergeRepo.shipmentDocuments(scope, target.id), {
        isCustomer: target.customerId === sender!.organizationId,
      });
      reply = copyReply(copies, target.ref, language);
      attachments = copies.flatMap((c) =>
        c.outcome === 'attach' ? [{ fileId: c.fileId, filename: c.filename }] : [],
      );
      if (copies.some((c) => c.outcome === 'person'))
        decision = {
          route: 'handover',
          reason: 'Asked for a document copy a person must send',
          aiWords: false,
        };
    }
  }
  // The status policy (02 §2.5.3, §3.9 step 5): a status question from a verified contact about exactly
  // one of their own shipments is answered from code's template, with no model words, and sent by itself.
  let policy: PolicyKey | null = null;
  if (
    read.ok &&
    read.data.intent === 'shipment_status' &&
    decision.route === 'draft' &&
    sender &&
    media.length === 0 &&
    policyOn(rules, 'concierge.autoReplyStatus')
  ) {
    const mine = [...new Set(named.map(refKey))].filter((r) => ownRefs.some((o) => refKey(o) === r));
    const target =
      mine.length === 1
        ? shipments.find((s) => refKey(s.ref) === mine[0])
        : mine.length === 0 && shipments.length === 1
          ? shipments[0]
          : undefined;
    if (target) {
      reply = statusReply(facts(target), language);
      policy = 'concierge.autoReplyStatus';
    }
  }
  // A drafted status answer always cites where the latest milestone came from and how old it is (§6.2):
  // code adds its own line when the model's words left it out.
  if (read.ok && read.data.intent === 'shipment_status' && decision.route === 'draft' && !policy) {
    const mine = [...new Set(named.map(refKey))].filter((r) => ownRefs.some((o) => refKey(o) === r));
    const target =
      mine.length === 1
        ? shipments.find((s) => refKey(s.ref) === mine[0])
        : mine.length === 0 && shipments.length === 1
          ? shipments[0]
          : undefined;
    const f = target ? facts(target) : null;
    if (f?.tracking && !reply.includes(f.tracking))
      reply = [reply, [f.tracking, f.trackingStale].filter(Boolean).join(' ')].join('\n\n');
  }
  return draftReply(deps, {
    message,
    pending,
    sender,
    phone,
    language,
    decision,
    reply,
    policy,
    attachments,
    read: read.ok ? { aiCallId: read.aiCallId, intent: read.data.intent } : null,
    ownRefs,
    assignees: assigneesOf(),
  });
}

/**
 * A handover notice (02 §3.9 step 6): to `concierge.handoverUserIds`, else the shipment's assigned user,
 * else the sales escalation user.
 */
async function tellStaff(
  deps: ConciergeDeps,
  assignees: string[],
  title: string,
  message: { bodyText: string | null },
  approvalId: string | null,
) {
  const { rules, scope } = deps;
  const to = rules.concierge.handoverUserIds.length
    ? rules.concierge.handoverUserIds
    : assignees.length
      ? assignees
      : rules.escalation.salesUserId
        ? [rules.escalation.salesUserId]
        : [];
  if (to.length === 0) return;
  await deps.notifier
    .notify({
      tenantId: scope.tenantId,
      recipients: to.map((userId) => ({ userId })),
      channels: ['in_app'],
      kind: 'system',
      title,
      body: (message.bodyText ?? '').slice(0, 200),
      link: approvalId ? `/app/approvals/${approvalId}` : '/app/approvals?dept=whatsapp',
      traceId: scope.ctx.traceId,
    })
    .catch((error: unknown) => deps.log?.warn({ event: 'concierge.notify_failed', err: error }));
}

/** "KCS-10342", "kcs 10342" and "KCS10342" are one shipment. */
const refKey = (ref: string) => ref.replace(/[^a-z0-9]/gi, '').toUpperCase();

type Decision = { route: 'draft' | 'pricing' | 'handover'; reason: string | null; aiWords: boolean };

/** The `send_whatsapp` approval, the conversation state, the handover notice and the audit. */
async function draftReply(
  deps: ConciergeDeps,
  input: {
    message: { id: string; bodyText: string | null };
    pending: Array<{ id: string }>;
    sender: Awaited<ReturnType<typeof conciergeRepo.senderByPhone>>;
    phone: string;
    language: 'en' | 'ar';
    decision: Decision;
    reply: string;
    policy?: PolicyKey | null;
    attachments: Array<{ fileId: string; filename: string }>;
    read: { aiCallId: string; intent: string } | null;
    ownRefs: string[];
    /** Shipment owners to notify of a handover when the rules name nobody. */
    assignees?: string[];
  },
): Promise<ConciergeOutcome> {
  const { scope, rules, now } = deps;
  const { message, pending, sender, phone, language, decision, reply, read, ownRefs } = input;
  const who = sender ? `${sender.contactName} (${displayOrganizationName(sender.organizationName)})` : phone;
  const result = await proposeApproval(
    {
      scope,
      notifier: deps.notifier,
      rules,
      now,
      ...(deps.log ? { log: deps.log } : {}),
      ...(deps.execute ? { execute: deps.execute } : {}),
    },
    {
      crewRoleKey: 'customer_service_officer',
      kind: 'send_whatsapp',
      policy: input.policy ?? null,
      title:
        decision.route === 'handover'
          ? `WhatsApp: ${who} needs a person`
          : decision.route === 'pricing'
            ? `WhatsApp: price request from ${who}`
            : `WhatsApp reply to ${who}`,
      summary: decision.reason ?? (message.bodyText ?? '').slice(0, 120),
      payload: {
        message: {
          channel: 'whatsapp',
          to: phone,
          contactId: sender?.contactId ?? null,
          body: reply,
          language,
          attachments: input.attachments,
        },
      },
      evidence: {
        promptKey: 'concierge.reply',
        intent: read?.intent ?? null,
        handover: decision.route === 'handover' ? decision.reason : null,
        shipments: ownRefs,
      },
      subjectType: 'message',
      subjectId: message.id,
      organizationId: sender?.organizationId ?? null,
      idempotencyKey: `send_whatsapp:${message.id}`,
      aiCallId: read?.aiCallId ?? null,
      auditSummary: `Customer Service Officer drafted a WhatsApp reply to ${who}`,
    },
  );
  await conciergeRepo.setConversationState(
    scope,
    pending.map((m) => m.id),
    decision.route === 'handover' ? 'needs_review' : 'open',
  );
  if (decision.route === 'pricing' && deps.send) await deps.send('quote.price', { messageId: message.id });
  if (decision.route === 'handover')
    await tellStaff(
      deps,
      input.assignees ?? [],
      `WhatsApp from ${who} needs you: ${decision.reason}`,
      message,
      result.id,
    );
  await writeAudit(scope, {
    action: 'whatsapp.answered',
    summary:
      decision.route === 'handover'
        ? `Customer Service Officer handed ${who}'s WhatsApp to a person: ${decision.reason}`
        : `Customer Service Officer drafted a WhatsApp reply to ${who}`,
    subjectType: 'message',
    subjectId: message.id,
    aiCallId: read?.aiCallId ?? null,
    feed: true,
  });
  return {
    kind: decision.route === 'draft' ? 'drafted' : decision.route,
    approvalId: result.id,
    reason: decision.reason,
  };
}
