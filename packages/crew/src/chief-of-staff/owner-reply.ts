import { callAi, type AiRuntime } from '@marsa/ai';
import type { ApprovalKind } from '@marsa/core/enums';
import { formatMoney } from '@marsa/core/format';
import { toBase } from '@marsa/core/invoices';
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
const UNCLEAR = "Sorry, I didn't catch that. Reply 1, 2 or 3, or open Marsa.";

interface Pending {
  approvalId: string;
  question: string;
  expiresAt: string;
  userId: string;
}

export async function handleOwnerReply(
  deps: OwnerReplyDeps,
  input: { userId: string; text: string },
): Promise<OwnerReplyOutcome> {
  const { scope, rules, now } = deps;
  const owner = (await usersRepo.listUsers(scope)).find((u) => u.id === input.userId && u.isActive);
  if (!owner) throw new Error('The reply is not from an active user of this tenant');

  // The decisions the owner can refer to: today's brief's, else what is pending for them now.
  const today = localDateString(now, deps.timeZone);
  const todays = await briefsRepo.briefOn(scope, { userId: owner.id, forDate: today });
  // A reply hours or days later still resolves against what is pending now; the confirmation is kept on
  // the latest brief either way.
  const brief = todays ?? (await briefsRepo.latestBrief(scope, owner.id));
  const decidable = await approvalsRepo.pendingForUser(scope, owner, rules);
  const listed = Array.isArray(todays?.content.decisions)
    ? (todays!.content.decisions as Array<{ index: number; approvalId: string; title: string | null }>)
    : decidable.slice(0, 3).map((a, i) => ({ index: i + 1, approvalId: a.id, title: a.title }));
  const stored = brief?.content.pending as Pending | undefined;
  const pending =
    stored && stored.userId === owner.id && Date.parse(stored.expiresAt) > now.getTime() ? stored : null;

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
  const clearPending = async () => {
    if (brief && stored) await briefsRepo.updateBriefContent(scope, brief.id, { pending: null });
  };

  if (!parsed.ok || parsed.data.confidence < 0.85) {
    await clearPending();
    return { kind: 'unclear', reply: await say(UNCLEAR) };
  }
  const intent = parsed.data;

  if (intent.intent === 'confirm_yes' && pending) {
    await clearPending();
    const found = decidable.find((a) => a.id === pending.approvalId);
    const still = found && !aboveWhatsAppLimit(found, owner, rules) ? found : null;
    if (!still)
      return {
        kind: 'refused',
        reply: await say(
          'That one is no longer waiting, or no longer within your limit. Open Marsa to see it.',
        ),
      };
    const decided = await approvalsRepo.approveApproval(scope, {
      id: still.id,
      user: owner,
      rules,
      now,
      timeZone: deps.timeZone,
      // The owner confirmed what was described, checks included; nothing is edited from WhatsApp.
      checksConfirmed: true,
      decisionNote: 'via WhatsApp',
    });
    if (!decided.ok)
      return {
        kind: 'refused',
        reply: await say(`I couldn't approve it: ${decided.message} It's still waiting in Marsa.`),
      };
    await writeAudit(scope, {
      action: 'approval.via_whatsapp',
      summary: `${owner.name} approved “${still.title}” on WhatsApp after confirming`,
      subjectType: 'approval',
      subjectId: still.id,
    });
    if (decided.status === 'approved') await deps.execute(still.id);
    // The executor replies "Done. …" once it has actually sent it.
    return { kind: 'approved', approvalId: still.id, reply: '' };
  }
  if (pending) {
    // Anything but a YES cancels the confirmation (D6).
    await clearPending();
    if (intent.intent === 'confirm_no' || intent.intent === 'other') {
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
            ? `Which one? Reply "approve 1", "approve 2" or "approve 3":\n${lines}`
            : 'Nothing is waiting for your decision right now.',
        ),
      };
    }
    const approval = decidable.find((a) => a.id === target.approvalId);
    if (!approval) {
      return {
        kind: 'refused',
        reply: await say(
          'That one is no longer waiting for you, or it is above your approval limit. Open Marsa to see it.',
        ),
      };
    }
    if (!WHATSAPP_APPROVABLE.includes(approval.kind)) {
      return {
        kind: 'refused',
        reply: await say('That one needs a look in Marsa: it cannot be approved from WhatsApp.'),
      };
    }
    if (aboveWhatsAppLimit(approval, owner, rules)) {
      return {
        kind: 'refused',
        reply: await say('That one is above your approval limit on WhatsApp: please decide it in Marsa.'),
      };
    }
    const question = await confirmationQuestion(scope, approval);
    if (brief) {
      await briefsRepo.updateBriefContent(scope, brief.id, {
        pending: {
          approvalId: approval.id,
          question,
          userId: owner.id,
          expiresAt: new Date(now.getTime() + CONFIRM_MINUTES * 60_000).toISOString(),
        } satisfies Pending,
      });
    }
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

/** D6: the owner's personal limit, else the tenant's WhatsApp limit, in the base currency. */
function aboveWhatsAppLimit(
  approval: { amountMinor: number | string | null; currency: string | null },
  owner: { approvalLimitMinor: number | null },
  rules: Rules,
): boolean {
  if (approval.amountMinor === null) return false;
  const amount = toBase(
    Number(approval.amountMinor),
    approval.currency ?? rules.invoices.fx.base,
    rules.invoices.fx,
  );
  return amount > (owner.approvalLimitMinor ?? rules.brief.whatsappApprovalLimitMinor);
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
