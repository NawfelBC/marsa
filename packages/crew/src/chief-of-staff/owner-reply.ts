import { callAi, type AiRuntime } from '@marsa/ai';
import type { ApprovalKind } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { hasRate, toBase } from '@marsa/core/invoices';
import type { Rules } from '@marsa/core/rules';
import { addDays, localDateString, zonedTime } from '@marsa/core/time';
import {
  approvalsRepo,
  briefsRepo,
  metrics,
  quotesRepo,
  usersRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';

// The owner's WhatsApp replies to the brief (02 §2.16, D6). The AI only reads the intent; code finds the
// one approval meant, checks the allow-list and the owner's limit, and asks "Reply YES to send …". Only a
// YES from the same owner within 10 minutes, with the approval still pending and still within the limit,
// approves it ("via WhatsApp"); anything else cancels the pending confirmation. Replies go back through
// internalNotify, inside the 24-hour window the owner's own message opened.

export interface OwnerReplyDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
  /** Queues the approval executor for an approved item (the only code that sends, D4). */
  execute: (approvalId: string) => Promise<void>;
}

export type OwnerReplyOutcome =
  | { kind: 'asked_confirmation'; approvalId: string; reply: string }
  | { kind: 'approved'; approvalId: string; reply: string }
  | { kind: 'clarify' | 'cancelled' | 'refused' | 'answered' | 'unclear' | 'other'; reply: string };

/** What the owner may approve from WhatsApp (02 §2.16): routine sends and posting, never settings. */
export const WHATSAPP_APPROVABLE: ApprovalKind[] = [
  'send_quote',
  'send_chase',
  'send_followup',
  'post_supplier_invoice',
];
const CONFIRM_MINUTES = 10;
/** The decisions the owner can refer to by number or name: the brief's, then what came in since. */
const MAX_LISTED = 8;
const UNCLEAR = "Sorry, I didn't catch that. Reply 1, 2 or 3, or open Marsa.";

export async function handleOwnerReply(
  deps: OwnerReplyDeps,
  input: { userId: string; text: string },
): Promise<OwnerReplyOutcome> {
  const { scope, rules, now } = deps;
  const team = await usersRepo.listUsers(scope);
  const owner = team.find((u) => u.id === input.userId && u.isActive);
  if (!owner) throw new Error('The reply is not from an active user of this tenant');

  // The decisions the owner can refer to: today's brief's, else what is pending for them now.
  const today = localDateString(now, deps.timeZone);
  const todays = await briefsRepo.briefOn(scope, { userId: owner.id, forDate: today });
  const decidable = await approvalsRepo.pendingForUser(scope, owner, rules);
  const fromBrief = Array.isArray(todays?.content.decisions)
    ? (todays!.content.decisions as Array<{ index: number; approvalId: string; title: string | null }>)
    : [];
  // What came in after the brief can be named too ("approve the Al Majid quote" for a quote drafted at
  // 09:41, 09 §3.3 scenario 5): numbered after the brief's own decisions, a few at most.
  // Quotes only: the scheduled scans' chases and follow-ups wait for the next brief, so what the owner
  // can name does not change with the hour.
  const later = decidable
    .filter((a) => a.kind === 'send_quote' && !fromBrief.some((d) => d.approvalId === a.id))
    .slice(0, Math.max(0, MAX_LISTED - fromBrief.length));
  const listed = [
    ...fromBrief,
    // With the summary, which names the customer ("Al Majid Trading · best AED 5,816"): titles alone
    // ("Quote ready: Air DXB → FRA") cannot tell two quotes apart.
    ...later.map((a, i) => ({
      index: fromBrief.length + i + 1,
      approvalId: a.id,
      title: [a.title, a.summary].filter(Boolean).join(' · '),
    })),
  ];
  const pending = await briefsRepo.pendingConfirmation(scope, owner.id, now);
  // Approving on WhatsApp is the brief recipients' channel (02 §2.16): others can ask, not decide.
  const recipients = rules.brief.recipients.length
    ? rules.brief.recipients
    : team.filter((u) => u.role === 'owner').map((u) => u.id);
  const mayDecide = recipients.includes(owner.id);

  const say = async (reply: string) => {
    await deps.notifier.notify({
      tenantId: scope.tenantId,
      recipients: [{ userId: owner.id }],
      channels: ['whatsapp'],
      kind: 'system',
      title: 'Marsa',
      body: reply,
      whatsapp: { text: reply, key: `owner-reply:${scope.ctx.traceId}` },
      traceId: scope.ctx.traceId,
    });
    return reply;
  };
  const clearPending = () => briefsRepo.clearConfirmation(scope, owner.id);

  // A plain YES needs no AI: a retry, or the AI being down, never loses a confirmed decision.
  const plainYes = /^\s*(yes|y|yes please|ok yes|نعم|ايوه|أيوه)[\s.!]*$/iu.test(input.text);
  let intent: { intent: string; decisionIndex: number | null; question: string | null } | null = null;
  if (!(plainYes && pending)) {
    const parsed = await callAi(deps.ai, {
      ctx: {
        tenantId: scope.tenantId,
        traceId: scope.ctx.traceId,
        crewRoleKey: 'chief_of_staff',
        anchor: deps.anchor ?? null,
      },
      promptKey: 'brief.parse_owner_reply',
      input: {
        message: input.text.slice(0, 2000),
        language: /\p{Script=Arabic}/u.test(input.text) ? 'ar' : 'en',
        briefDecisions: listed.map((d) => ({ index: d.index, title: d.title ?? '' })),
        pendingConfirmation: pending ? { question: pending.question } : null,
      },
      ...(deps.jobId ? { jobId: deps.jobId } : {}),
    });
    // Unclear: ask again; a pending confirmation stays until its 10 minutes are up. An approval meant
    // for one of several items ("the Al Majid quote" with two of them waiting) asks which one instead.
    if (!parsed.ok) return { kind: 'unclear', reply: await say(UNCLEAR) };
    const sure = parsed.data.confidence >= 0.85;
    if (!sure && parsed.data.intent !== 'approve') return { kind: 'unclear', reply: await say(UNCLEAR) };
    intent = sure ? parsed.data : { ...parsed.data, decisionIndex: null };
  }

  if ((plainYes || intent?.intent === 'confirm_yes') && pending) {
    const found = decidable.find((a) => a.id === pending.approvalId);
    const reason = !mayDecide
      ? 'Approvals on WhatsApp are for the brief’s recipients. Open Marsa to decide it.'
      : !found
        ? 'That one is no longer waiting for you. Open Marsa to see it.'
        : refusal(found, owner, rules);
    if (reason || !found) {
      await clearPending();
      return { kind: 'refused', reply: await say(reason ?? 'That one is no longer waiting for you.') };
    }
    const decided = await approvalsRepo.approveApproval(scope, {
      id: found.id,
      user: owner,
      rules,
      now,
      timeZone: deps.timeZone,
      // A failed check appearing since the question was asked stops it: that needs a look in Marsa.
      checksConfirmed: false,
      decisionNote: 'via WhatsApp',
    });
    if (!decided.ok) {
      await clearPending();
      return {
        kind: 'refused',
        reply: await say(`I couldn't approve it: ${decided.message} It's still waiting in Marsa.`),
      };
    }
    if (decided.status === 'copied') {
      await clearPending();
      return {
        kind: 'approved',
        approvalId: found.id,
        reply: await say(
          decided.handSend
            ? 'Approved. Marsa cannot send from your mailbox: the email is ready in Marsa to send from your own email, then mark it sent.'
            : 'Approved, but nothing was sent: this crew member works in draft-only mode. The draft is ready to copy in Marsa.',
        ),
      };
    }
    if (!decided.repeat) {
      await writeAudit(scope, {
        action: 'approval.via_whatsapp',
        summary: `${owner.name} approved “${found.title}” on WhatsApp after confirming`,
        subjectType: 'approval',
        subjectId: found.id,
      });
    }
    // Queued before the confirmation is cleared: a retry of this job re-queues it (the executor sends once).
    await deps.execute(found.id);
    await clearPending();
    // The executor replies "Done. …" once it has actually sent it.
    return { kind: 'approved', approvalId: found.id, reply: '' };
  }
  if (!intent) return { kind: 'unclear', reply: await say(UNCLEAR) };
  if (pending) {
    // Anything but a YES cancels the confirmation (D6).
    await clearPending();
    if (intent.intent === 'confirm_no' || intent.intent === 'other' || intent.intent === 'confirm_yes') {
      return { kind: 'cancelled', reply: await say("OK, I won't send it. It's still waiting in Marsa.") };
    }
  }

  if (intent.intent === 'approve') {
    const target =
      intent.decisionIndex !== null ? listed.find((d) => d.index === intent.decisionIndex) : null;
    if (!target) {
      const lines = listed.map((d) => `${d.index}. ${d.title ?? ''}`).join('\n');
      return {
        kind: 'clarify',
        reply: await say(
          listed.length
            ? `Which one? Reply "approve" and its number:\n${lines}`
            : 'Nothing is waiting for your decision right now.',
        ),
      };
    }
    const approval = decidable.find((a) => a.id === target.approvalId);
    if (!mayDecide) {
      return {
        kind: 'refused',
        reply: await say('Approvals on WhatsApp are for the brief’s recipients. Open Marsa to decide it.'),
      };
    }
    if (!approval) {
      return {
        kind: 'refused',
        reply: await say(
          'That one is no longer waiting for you, or it is above your approval limit. Open Marsa to see it.',
        ),
      };
    }
    const reason = refusal(approval, owner, rules);
    if (reason) return { kind: 'refused', reply: await say(reason) };
    // A failed check needs "Approve anyway?" with the evidence in front of the approver (02 §2.5.2).
    const failed = await approvalsRepo.failedChecksOf(scope, approval);
    if (failed.length > 0) {
      return {
        kind: 'refused',
        reply: await say(`That one has a failed check (${failed.join('; ')}): please look at it in Marsa.`),
      };
    }
    const question = await confirmationQuestion(scope, approval);
    await briefsRepo.setConfirmation(scope, {
      userId: owner.id,
      approvalId: approval.id,
      question,
      expiresAt: new Date(now.getTime() + CONFIRM_MINUTES * 60_000),
    });
    return { kind: 'asked_confirmation', approvalId: approval.id, reply: await say(question) };
  }
  if (intent.intent === 'reject') {
    return {
      kind: 'refused',
      reply: await say('To turn it down, open it in Marsa and say why: the crew learns from it.'),
    };
  }
  if (intent.intent === 'question') {
    return { kind: 'answered', reply: await say(await answer(deps, intent.question ?? input.text)) };
  }
  if (intent.intent === 'open_app')
    return { kind: 'other', reply: await say('Mission Control is open for you in Marsa.') };
  return {
    kind: 'other',
    reply: await say('Reply with a number from the brief to approve it, or open Marsa.'),
  };
}

/**
 * Why an item cannot be approved on WhatsApp, or null: kinds outside the allow-list, and amounts above the
 * owner's personal limit, else the tenant's WhatsApp limit, in the base currency (D6). An amount in a
 * currency without an exchange rate cannot be compared, so it is decided in Marsa.
 */
function refusal(
  approval: { kind: ApprovalKind; amountMinor: number | string | null; currency: string | null },
  owner: { approvalLimitMinor: number | null },
  rules: Rules,
): string | null {
  if (!WHATSAPP_APPROVABLE.includes(approval.kind)) {
    return 'That one needs a look in Marsa: it cannot be approved from WhatsApp.';
  }
  if (approval.amountMinor === null) return null;
  const fx = rules.invoices.fx;
  const currency = approval.currency ?? fx.base;
  if (!hasRate(currency, fx)) return `There is no exchange rate for ${currency}: please decide it in Marsa.`;
  const amount = toBase(Number(approval.amountMinor), currency, fx);
  return amount > (owner.approvalLimitMinor ?? rules.brief.whatsappApprovalLimitMinor)
    ? 'That one is above your approval limit on WhatsApp: please decide it in Marsa.'
    : null;
}

/** "Reply YES to send Q-1194 (AED 5,816) to Al Majid Trading." — the facts from code (D6). */
async function confirmationQuestion(
  scope: TenantDb,
  approval: Awaited<ReturnType<typeof approvalsRepo.pendingForUser>>[number],
): Promise<string> {
  const amount =
    approval.amountMinor !== null
      ? formatMoney(Number(approval.amountMinor), approval.currency ?? 'AED')
      : null;
  if (approval.kind === 'send_quote' && typeof approval.payload.quoteId === 'string') {
    const quote = await quotesRepo.getQuoteDetail(scope, approval.payload.quoteId);
    if (quote) {
      return `Reply YES to send ${quote.number}${amount ? ` (${amount})` : ''} to ${quote.customerName ?? 'the customer'}.`;
    }
  }
  if (approval.kind === 'post_supplier_invoice')
    return `Reply YES to post “${approval.title}”${amount ? ` (${amount})` : ''}.`;
  return `Reply YES to send “${approval.title}”${approval.summary ? `, ${approval.summary}` : ''}.`;
}

/** Answers from the metrics (02 §2.16), or says who can help: never a guess. */
async function answer(deps: OwnerReplyDeps, question: string): Promise<string> {
  const q = question.toLowerCase();
  const tz = deps.timeZone;
  const day = (offset: number) => {
    const date = addDays(localDateString(deps.now, tz), offset);
    return { start: zonedTime(date, '00:00', tz), end: zonedTime(addDays(date, 1), '00:00', tz) };
  };
  if (/(arriv|تصل|يصل)/.test(q)) {
    const tomorrow = /(tomorrow|غد)/.test(q);
    const n = await metrics.arrivalsBetween(deps.scope, day(tomorrow ? 1 : 0));
    return `${n} shipment${n === 1 ? '' : 's'} ${n === 1 ? 'arrives' : 'arrive'} ${tomorrow ? 'tomorrow' : 'today'}.`;
  }
  if (/(flag|money|caught|مبلغ)/.test(q)) {
    const start = zonedTime(`${localDateString(deps.now, tz).slice(0, 8)}01`, '00:00', tz);
    const stats = await metrics.invoiceStats(deps.scope, { start, end: deps.now });
    return `${formatMoney(stats.moneyFlaggedMinor, deps.rules.invoices.fx.base)} flagged on supplier invoices this month, before payment.`;
  }
  const managers = (await usersRepo.listUsers(deps.scope)).filter((u) => u.role === 'manager' && u.isActive);
  return `I can't answer that yet.${managers[0] ? ` ${managers[0].name.split(' ')[0]} can help.` : ''}`;
}
