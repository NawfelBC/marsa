import { draftLanguage } from '@marsa/core/drafts';
import { callAi, type AiRuntime, type PromptInput } from '@marsa/ai';
import { displayOrganizationName } from '@marsa/core/names';
import { amountText } from '@marsa/core/pipeline';
import type { Rules } from '@marsa/core/rules';
import { businessDaysBetween, followupDue } from '@marsa/core/sales';
import { localDateString } from '@marsa/core/time';
import { salesRepo, tenantsRepo, writeAudit, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { signatureOf } from '../pricing-officer/price-quote';
import { recordTask } from '../shared/live';
import { proposeApproval } from '../shared/propose';

// The Sales Coordinator's daily follow-ups (02 §3.8 steps 1–4): quotes past their validity expire, and
// every sent quote the customer has not answered after the business days set gets a short follow-up
// drafted (`followup.draft`), waiting for a person's approval like every email out (D4).

export interface SalesDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  timeZone: string;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

const MODE_WORD: Record<string, string> = {
  air: 'Air freight',
  sea_fcl: 'Sea freight',
  sea_lcl: 'LCL',
  road: 'Road freight',
};

const LONG_DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
/** "Thursday 29 October" for a YYYY-MM-DD date. */
export const longDay = (date: string) => LONG_DAY.format(new Date(`${date}T12:00:00Z`)).replace(',', '');

/** "on Friday", "yesterday", "5 days ago": when the quote went out, as the follow-up says it. */
export function sentWords(sentAt: Date, now: Date, timeZone: string): string {
  const day = (d: Date) => Date.parse(`${localDateString(d, timeZone)}T00:00:00Z`);
  const days = Math.round((day(now) - day(sentAt)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `on ${new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone }).format(sentAt)}`;
  return `${days} days ago`;
}

/** Sent quotes past their validity expire, every day including weekends (02 §3.8 step 4). */
export async function expireQuotes(deps: Pick<SalesDeps, 'scope' | 'now' | 'timeZone'>): Promise<string[]> {
  const { scope, now, timeZone } = deps;
  const expired = await salesRepo.expireSentQuotes(scope, localDateString(now, timeZone), now);
  if (expired.length) {
    await writeAudit(scope, {
      action: 'quotes.expired',
      summary: `${expired.length} quote${expired.length === 1 ? '' : 's'} expired without an answer (${expired.join(', ')})`,
      feed: true,
    });
  }
  return expired;
}

export async function draftFollowups(deps: SalesDeps): Promise<{ drafted: number; expired: string[] }> {
  const { scope, rules, now, timeZone } = deps;
  const expired = await expireQuotes(deps);
  const calendar = {
    timeZone,
    workingDays: rules.general.workingDays,
    publicHolidays: rules.general.publicHolidays,
  };
  const tenant = await tenantsRepo.getTenant(scope);
  const signature = await signatureOf(scope, rules, tenant.name);
  let drafted = 0;
  for (const q of await salesRepo.followupCandidates(scope)) {
    const verdict = followupDue(
      {
        status: 'sent',
        sentAt: q.sentAt,
        validUntil: q.validUntil,
        followupCount: q.followupCount,
        lastFollowupAt: q.lastFollowupAt,
        lastInboundAt: q.lastInboundAt,
        superseded: q.superseded,
        snoozedUntil: q.followupSnoozedUntil,
        openFollowup: q.openFollowup,
      },
      now,
      rules.sales,
      calendar,
    );
    if (!verdict.due || !q.contactEmail || !q.sentAt) continue;
    try {
      await draftOne(deps, q, {
        signature,
        number: q.followupCount + 1,
        quietDays: businessDaysBetween(q.sentAt, now, calendar),
      });
      drafted++;
    } catch (error) {
      // One quote's failure never stops the others; the next scan tries it again.
      deps.log?.warn({ event: 'followup.draft_failed', quoteId: q.id, err: error });
    }
  }
  return { drafted, expired };
}

async function draftOne(
  deps: SalesDeps,
  q: salesRepo.FollowupCandidate,
  ctx: { signature: string; number: number; quietDays: number },
): Promise<void> {
  const { scope, rules, now, timeZone } = deps;
  const customer = q.customerName ? displayOrganizationName(q.customerName) : 'Customer';
  const language = draftLanguage(rules, q.preferredLanguage);
  // The option to mention: the recommended one, else the first.
  const pick = Math.max(
    0,
    q.options.findIndex((o) => o.recommended === true),
  );
  const total = amountText(q.options, pick);
  const label = q.options[pick]?.label;
  const best = typeof label === 'string' && total ? `${label}: ${total}` : null;
  const input: PromptInput<'followup.draft'> = {
    kind: 'quote_followup',
    channel: 'email',
    customer: { name: customer, contactName: q.contactName, language },
    followupNumber: ctx.number,
    quote: {
      number: q.number,
      route: [
        MODE_WORD[q.mode ?? ''] ?? 'Freight',
        q.originName && q.destinationName ? `${q.originName} → ${q.destinationName}` : null,
      ]
        .filter(Boolean)
        .join(' '),
      bestOption: best,
      validUntil: q.validUntil ? longDay(q.validUntil) : null,
      sent: sentWords(q.sentAt!, now, timeZone),
    },
    history: null,
    signature: ctx.signature,
  };
  const drafted = await callAi(deps.ai, {
    ctx: {
      tenantId: scope.tenantId,
      traceId: scope.ctx.traceId,
      crewRoleKey: 'sales_coordinator',
      anchor: deps.anchor ?? null,
    },
    promptKey: 'followup.draft',
    input,
    subject: { type: 'quote', id: q.id },
    memoryScope: { organizationId: q.customerId },
    ...(deps.jobId ? { jobId: deps.jobId } : {}),
  });
  // Without a usable draft, the code's own short reminder goes to the person.
  const subject = drafted.ok && drafted.data.subject ? drafted.data.subject : `Following up: ${q.number}`;
  const body = drafted.ok
    ? drafted.data.body
    : [
        `Dear ${q.contactName ?? `${customer} team`},`,
        '',
        `Following up on our quote ${q.number}${best ? ` (${best})` : ''}${input.quote!.validUntil ? `, valid until ${input.quote!.validUntil}` : ''}. Shall we go ahead, or is there anything we can adjust?`,
        '',
        ctx.signature,
      ].join('\n');
  const proposed = await proposeApproval(
    { scope, notifier: deps.notifier, rules, now, ...(deps.log ? { log: deps.log } : {}) },
    {
      crewRoleKey: 'sales_coordinator',
      kind: 'send_followup',
      title: `Follow-up drafted, no reply in ${ctx.quietDays} days`,
      summary: `${customer} · ${q.number}`,
      payload: {
        quoteId: q.id,
        message: {
          channel: 'email',
          fromMailboxId: q.mailboxId,
          to: [{ email: q.contactEmail!, name: q.contactName ?? customer, contactId: null }],
          subject:
            subject.startsWith('Re:') || subject.includes(q.number) ? subject : `${subject} (${q.number})`,
          body,
          language,
          inReplyToMessageId: q.requestMessageId,
        },
      },
      subjectType: 'quote',
      subjectId: q.id,
      organizationId: q.customerId,
      idempotencyKey: `send_followup:${q.id}:${ctx.number}`,
      aiCallId: drafted.ok ? drafted.aiCallId : null,
      auditSummary: `Sales Coordinator drafted follow-up ${ctx.number} for ${q.number} (${customer})`,
    },
  );
  if (!proposed.created) return;
  await recordTask(
    scope,
    {
      roleKey: 'sales_coordinator',
      kind: 'followup.draft',
      title: `${q.number} · ${customer}`,
      subjectType: 'quote',
      subjectId: q.id,
      href: `/app/quotes/${q.id}`,
      steps: [
        { label: `${q.number} · ${customer} · no reply in ${ctx.quietDays} days`, stage: 'check' },
        { label: `Follow-up drafted for ${q.contactName ?? customer}`, stage: 'draft' },
      ],
      summary: 'Waiting for your approval',
      approvalId: proposed.id,
    },
    deps.log,
  );
  // The task count (Mission Control, reports) reads `followup.drafted`; the feed line is the approval's own.
  await writeAudit(scope, {
    action: 'followup.drafted',
    summary: `Sales Coordinator drafted follow-up ${ctx.number} for ${q.number} (${customer})`,
    subjectType: 'quote',
    subjectId: q.id,
    details: { approvalId: proposed.id, followupNumber: ctx.number },
  });
}
