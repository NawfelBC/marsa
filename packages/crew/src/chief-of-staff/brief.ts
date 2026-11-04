import { callAi, type AiRuntime } from '@marsa/ai';
import { briefPeriod, briefTemplate, renderBrief, replyTime, type BriefPeriod } from '@marsa/core/brief';
import { APPROVAL_PRIORITIES } from '@marsa/core/enums';
import { clockTime, localDay } from '@marsa/core/metrics';
import type { Rules } from '@marsa/core/rules';
import { localDateString, weekdayOf } from '@marsa/core/time';
import {
  approvalsRepo,
  briefsRepo,
  metrics,
  tenantsRepo,
  usersRepo,
  writeAudit,
  type TenantDb,
} from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';
import { recordTask } from '../shared/live';

// The Chief of Staff's morning brief (02 §3.5, D16, D25): figures from the shared metric functions, the
// three decisions the owner can make now, the AI phrasing only their short titles, the fixed WhatsApp
// template filled by code, one a day, sent through internalNotify (email when WhatsApp cannot reach).

export interface ChiefDeps {
  scope: TenantDb;
  ai: AiRuntime;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  anchor?: Date | null;
  jobId?: string;
  log?: Logger;
}

export type BriefOutcome =
  | { kind: 'sent'; briefId: string; recipients: number; text: string }
  | {
      kind: 'skipped';
      reason:
        | 'disabled'
        | 'not_a_brief_day'
        | 'holiday'
        | 'too_late'
        | 'already_sent'
        | 'no_recipient'
        | 'no_activity';
    };

/** A brief delayed past this local time is skipped: never a morning brief at noon or at night. */
const LATEST = '11:00';

/** "13:30" + 120 → "15:30" (capped at 23:59). */
function addMinutesToClock(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export async function composeAndSendBrief(
  deps: ChiefDeps,
  input: {
    timeZone: string;
    /**
     * The demo's "Send brief now" (09 §3.4): ignores the day, time and once-a-day guards (logged), and
     * shows today's figures so far under "Yesterday", as the mockup's live moment does (09 §1.5).
     */
    demoNow?: boolean;
    /** Settings › Owner's brief "Send me a test" (02 §2.11): now, to this user only, like demoNow. */
    testFor?: string;
  },
): Promise<BriefOutcome> {
  const { scope, rules, now } = deps;
  if (input.testFor) input = { ...input, demoNow: true };
  const tz = input.timeZone;
  const brief = rules.brief;
  const today = localDateString(now, tz);
  if (!input.demoNow) {
    if (!brief.enabled) return { kind: 'skipped', reason: 'disabled' };
    if (!brief.days.includes(weekdayOf(today))) return { kind: 'skipped', reason: 'not_a_brief_day' };
    if (rules.general.publicHolidays.includes(today)) return { kind: 'skipped', reason: 'holiday' };
    // Never a morning brief at noon; a brief set later than 11:00 gets two hours of slack instead.
    const latest = brief.time > LATEST ? addMinutesToClock(brief.time, 120) : LATEST;
    if (clockTime(now, tz) > latest) return { kind: 'skipped', reason: 'too_late' };
  }

  const team = (await usersRepo.listUsers(scope)).filter((u) => u.isActive && u.role !== 'operator');
  const recipients = input.testFor
    ? team.filter((u) => u.id === input.testFor)
    : (brief.recipients.length
        ? team.filter((u) => brief.recipients.includes(u.id))
        : team.filter((u) => u.role === 'owner')
      ).slice(0, 5);
  if (recipients.length === 0) return { kind: 'skipped', reason: 'no_recipient' };

  const tenant = await tenantsRepo.getTenant(scope);
  let sent = 0;
  let quietAlerted = false;
  let last: { briefId: string; text: string } | null = null;
  for (const user of recipients) {
    // Once a day: a brief composed, being sent, sent or skipped for today is not looked at again.
    const existing = input.demoNow
      ? null
      : await briefsRepo.briefOn(scope, { userId: user.id, forDate: today });
    if (existing && ['sending', 'sent', 'skipped'].includes(existing.status)) continue;
    const previous = await briefsRepo.latestBrief(scope, user.id);
    const period: BriefPeriod = input.demoNow
      ? { ...localDay(now, tz), end: now, label: 'Yesterday' }
      : briefPeriod(previous?.periodEnd ?? null, now, tz, rules.general.workingDays);
    const figures = await metrics.briefFigures(scope, period, rules.invoices.fx);
    const quiet =
      figures.shipmentsMoved +
        figures.quoteRequests +
        figures.checked +
        figures.quotesWon +
        figures.delivered ===
      0;
    if (quiet && !input.demoNow) {
      // A tenant with nothing yet: no empty brief, the operator hears about it instead, once that day (the
      // skipped row stops the next runs).
      await briefsRepo.saveBrief(scope, {
        forDate: today,
        periodStart: period.start,
        periodEnd: period.end,
        recipientUserId: user.id,
        content: { figures, periodLabel: period.label, skipped: 'no_activity' },
        textRendered: '',
        aiCallId: null,
        status: 'skipped',
      });
      if (quietAlerted) continue;
      quietAlerted = true;
      await deps.notifier
        .notify({
          tenantId: scope.tenantId,
          recipients: [{ operatorAlert: true }],
          channels: ['email'],
          kind: 'system',
          title: `${tenant.name}: no activity for the morning brief`,
          body: 'Nothing happened in the brief period, so no brief was sent. Check the mailbox connection.',
          traceId: scope.ctx.traceId,
        })
        .catch((error: unknown) => deps.log?.warn({ event: 'brief.alert_failed', err: error }));
      continue;
    }

    // Up to three decisions the recipient can make, the most pressing first: priority, then the amount.
    const pending = (await approvalsRepo.pendingForUser(scope, user, rules))
      .sort(
        (a, b) =>
          APPROVAL_PRIORITIES.indexOf(a.priority) - APPROVAL_PRIORITIES.indexOf(b.priority) ||
          Number(b.amountMinor ?? -1) - Number(a.amountMinor ?? -1) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )
      .slice(0, 3);
    const decisions = pending.map((a) => ({
      facts: [a.title, a.summary].filter(Boolean).join(': '),
      title: null as string | null,
    }));
    const salutation = user.salutation ?? user.name;
    let aiCallId: string | null = null;
    if (decisions.length > 0) {
      const titled = await callAi(deps.ai, {
        ctx: {
          tenantId: scope.tenantId,
          traceId: scope.ctx.traceId,
          crewRoleKey: 'chief_of_staff',
          anchor: deps.anchor ?? null,
        },
        promptKey: 'brief.write',
        input: {
          ownerSalutation: salutation,
          language: 'en',
          periodLabel: period.label,
          metrics: {
            shipmentsMoved: figures.shipmentsMoved,
            delivered: figures.delivered,
            quoteRequests: figures.quoteRequests,
            medianFirstReply: replyTime(figures.medianFirstReplySeconds),
            quotesWon: figures.quotesWon,
            checked: figures.checked,
            flaggedInvoices: figures.flaggedInvoices,
          },
          decisions: decisions.map((d, i) => ({ index: i + 1, facts: d.facts })),
          highlights: [],
        },
        ...(deps.jobId ? { jobId: deps.jobId } : {}),
      });
      // The brief always goes out: without the AI, the plain facts are the titles.
      if (titled.ok) {
        titled.data.decisionTitles.forEach((t, i) => {
          if (decisions[i] && t) decisions[i]!.title = t;
        });
        aiCallId = titled.aiCallId;
      }
    }
    const template = briefTemplate({ salutation, period, figures, decisions, currency: tenant.currency });
    const text = renderBrief(template);
    // "Send me a test" is not today's brief: stored as one, it would stop the real 07:30 brief ("already
    // sent") or overwrite the one the owner's WhatsApp replies are read against.
    if (input.testFor) {
      await deps.notifier.notify({
        tenantId: scope.tenantId,
        recipients: [{ userId: user.id }],
        channels: brief.channel === 'whatsapp' ? ['whatsapp'] : ['email'],
        kind: 'system',
        title: `Morning brief (test) · ${period.label}`,
        body: text,
        link: '/app',
        email: {
          subject: `Morning brief (test) · ${period.label}`,
          heading: `Good morning, ${salutation}`,
          paragraphs: text.split('\n').slice(1),
          action: { label: 'Open Mission Control', url: '/app' },
        },
        whatsapp: {
          template: { name: template.template, language: 'en', params: template.params },
          text,
          key: `brief-test:${scope.tenantId}:${user.id}:${now.getTime()}`,
        },
        traceId: scope.ctx.traceId,
      });
      sent += 1;
      last = { briefId: '', text };
      continue;
    }
    const saved = await briefsRepo.saveBrief(scope, {
      forDate: today,
      periodStart: period.start,
      periodEnd: period.end,
      recipientUserId: user.id,
      content: {
        template: template.template,
        params: template.params,
        figures,
        decisions: pending.map((a, i) => ({
          index: i + 1,
          approvalId: a.id,
          title: template.params[11 + i] ?? null,
        })),
        periodLabel: period.label,
      },
      textRendered: text,
      aiCallId,
      replace: input.demoNow === true,
    });
    if (!(await briefsRepo.claimForSending(scope, saved.id))) continue;
    if (input.demoNow) {
      deps.log?.info({
        event: 'brief.demo_override',
        userId: user.id,
        note: 'Send brief now: once-a-day guard ignored',
      });
    }
    const channels = brief.channel === 'whatsapp' ? (['whatsapp'] as const) : (['email'] as const);
    // A stable key: a retry reaches the same stored message instead of a second one.
    const key = `brief:${scope.tenantId}:${today}:${input.demoNow ? now.getTime() : 'daily'}`;
    const result = await deps.notifier
      .notify({
        tenantId: scope.tenantId,
        recipients: [{ userId: user.id }],
        channels: [...channels],
        kind: 'system',
        title: `Morning brief · ${period.label}`,
        body: text,
        link: '/app',
        email: {
          subject: `Morning brief · ${period.label}`,
          heading: `Good morning, ${salutation}`,
          paragraphs: text.split('\n').slice(1),
          action: { label: 'Open Mission Control', url: '/app' },
        },
        whatsapp: {
          template: { name: template.template, language: 'en', params: template.params },
          text,
          key,
        },
        traceId: scope.ctx.traceId,
      })
      .catch(async (error: unknown) => {
        // Nothing went out: the next run may try again.
        await briefsRepo.markBriefFailed(scope, saved.id);
        throw error;
      });
    const viaWhatsApp = result.whatsapp?.[0];
    await briefsRepo.markBriefSent(scope, {
      id: saved.id,
      status: 'sent',
      messageId: viaWhatsApp?.messageId ?? null,
      sentAt: now,
      channel: viaWhatsApp ? 'whatsapp' : 'email',
    });
    await recordTask(
      scope,
      {
        roleKey: 'chief_of_staff',
        kind: 'brief.send',
        title: `Morning brief · ${salutation}`,
        subjectType: 'brief',
        subjectId: saved.id,
        steps: [
          { label: 'Gathered yesterday’s figures and today’s decisions', stage: 'read' },
          { label: 'Brief written from those figures', stage: 'draft' },
          { label: `Sent by ${viaWhatsApp ? 'WhatsApp' : 'email'} to ${salutation}`, stage: 'send' },
        ],
        summary: `Sent to ${salutation}`,
      },
      deps.log,
    );
    await writeAudit(scope, {
      action: 'brief.sent',
      summary: `Chief of Staff sent the morning brief (${viaWhatsApp ? 'WhatsApp' : 'email'} to ${salutation})`,
      subjectType: 'brief',
      subjectId: saved.id,
      details: {
        channel: viaWhatsApp ? 'whatsapp' : 'email',
        fallback: result.fallbacks?.[0]?.reason ?? null,
      },
      feed: true,
    });
    // WhatsApp was wanted but the brief went by email (template not approved, no number): the operator
    // is told, so it does not quietly stay on email (02 §3.5 step 3).
    const fallback =
      brief.channel === 'whatsapp' && !viaWhatsApp ? (result.fallbacks?.[0]?.reason ?? null) : null;
    if (fallback && !input.demoNow)
      await deps.notifier
        .notify({
          tenantId: scope.tenantId,
          recipients: [{ operatorAlert: true }],
          channels: ['email'],
          kind: 'system',
          title: `${tenant.name}: the morning brief went by email, not WhatsApp`,
          body: `${salutation}: ${fallback}`,
          traceId: scope.ctx.traceId,
        })
        .catch((error: unknown) => deps.log?.warn({ event: 'brief.fallback_alert_failed', err: error }));
    sent++;
    last = { briefId: saved.id, text };
  }
  return last
    ? { kind: 'sent', briefId: last.briefId, recipients: sent, text: last.text }
    : { kind: 'skipped', reason: quietAlerted ? 'no_activity' : 'already_sent' };
}
