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

export async function composeAndSendBrief(
  deps: ChiefDeps,
  input: {
    timeZone: string;
    /**
     * The demo's "Send brief now" (09 §3.4): ignores the day, time and once-a-day guards (logged), and
     * shows today's figures so far under "Yesterday", as the mockup's live moment does (09 §1.5).
     */
    demoNow?: boolean;
  },
): Promise<BriefOutcome> {
  const { scope, rules, now } = deps;
  const tz = input.timeZone;
  const brief = rules.brief;
  const today = localDateString(now, tz);
  if (!input.demoNow) {
    if (!brief.enabled) return { kind: 'skipped', reason: 'disabled' };
    if (!brief.days.includes(weekdayOf(today))) return { kind: 'skipped', reason: 'not_a_brief_day' };
    if (rules.general.publicHolidays.includes(today)) return { kind: 'skipped', reason: 'holiday' };
    if (clockTime(now, tz) > LATEST) return { kind: 'skipped', reason: 'too_late' };
  }

  const team = (await usersRepo.listUsers(scope)).filter((u) => u.isActive && u.role !== 'operator');
  const recipients = (
    brief.recipients.length
      ? team.filter((u) => brief.recipients.includes(u.id))
      : team.filter((u) => u.role === 'owner')
  ).slice(0, 5);
  if (recipients.length === 0) return { kind: 'skipped', reason: 'no_recipient' };

  const tenant = await tenantsRepo.getTenant(scope);
  let sent = 0;
  let last: { briefId: string; text: string } | null = null;
  for (const user of recipients) {
    if (!input.demoNow && (await briefsRepo.briefOn(scope, { userId: user.id, forDate: today }))?.sentAt)
      continue;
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
      // A tenant with nothing yet: no empty brief, the operator hears about it instead.
      await deps.notifier
        .notify({
          tenantId: null,
          recipients: [{ operatorAlert: true }],
          channels: ['email'],
          kind: 'system',
          title: `${tenant.name}: no activity for the morning brief`,
          body: 'Nothing happened in the brief period, so no brief was sent. Check the mailbox connection.',
          traceId: scope.ctx.traceId,
        })
        .catch((error: unknown) => deps.log?.warn({ event: 'brief.alert_failed', err: error }));
      return { kind: 'skipped', reason: 'no_activity' };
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
    if (input.demoNow) {
      deps.log?.info({
        event: 'brief.demo_override',
        userId: user.id,
        note: 'Send brief now: once-a-day guard ignored',
      });
    }
    const channels = brief.channel === 'whatsapp' ? (['whatsapp'] as const) : (['email'] as const);
    const result = await deps.notifier.notify({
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
        key: `brief:${saved.id}:${now.getTime()}`,
      },
      traceId: scope.ctx.traceId,
    });
    const viaWhatsApp = result.whatsapp?.[0];
    await briefsRepo.markBriefSent(scope, {
      id: saved.id,
      status: 'sent',
      messageId: viaWhatsApp?.messageId ?? null,
      sentAt: now,
      channel: viaWhatsApp ? 'whatsapp' : 'email',
    });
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
    sent++;
    last = { briefId: saved.id, text };
  }
  return last
    ? { kind: 'sent', briefId: last.briefId, recipients: sent, text: last.text }
    : { kind: 'skipped', reason: 'already_sent' };
}
