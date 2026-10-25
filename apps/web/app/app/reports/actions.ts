'use server';

import { hasAtLeast } from '@marsa/core/roles';
import { reportsRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { appUrl } from '@/lib/notify';
import { notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { reportView } from './_lib/view';

// The Reports page's actions (02 §2.12): send the report to the owner on WhatsApp (an internal send
// through internalNotify, in the languages the owner chose, D30) and write a period's report now.

export interface ReportActionState {
  error: string | null;
  done?: string;
}

const Period = z.object({
  kind: z.enum(['week', 'month']),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slug: z.string().regex(/^\d{4}-(W\d{2}|\d{2})$/),
});

export const sendReportAction = tracedAction(
  async (_prev: ReportActionState, formData: FormData): Promise<ReportActionState> => {
    const parsed = Period.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: 'This report no longer exists.' };
    const { user, scope } = await requireAppUser('/app/reports');
    if (!hasAtLeast(user.role, 'manager'))
      return { error: 'Only a manager or the owner can send the report.' };
    if (user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are sending as ${user.name}.` };
    }
    const [report, rules, tenant, team] = await Promise.all([
      reportsRepo.getReport(scope, { periodKind: parsed.data.kind, periodStart: parsed.data.start }),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
      usersRepo.listUsers(scope),
    ]);
    if (!report) return { error: 'This report has not been written yet.' };
    const view = reportView(report, tenant.currency);
    const recipients = (
      rules.brief.recipients.length
        ? team.filter((u) => rules.brief.recipients.includes(u.id))
        : team.filter((u) => u.role === 'owner')
    ).filter((u) => u.isActive);
    if (recipients.length === 0) return { error: 'There is no owner to send it to.' };
    const link = appUrl(`/app/reports/${parsed.data.slug}`);
    for (const language of rules.brief.weeklyReportLanguages) {
      const headline = view.narrative?.[language].headline ?? null;
      const text =
        language === 'ar'
          ? [
              `نتائج ${view.label}`,
              `${view.tasks} مهمة · ${view.hours} من وقت الفريق (تقديري) · ${view.caught} أخطاء اكتُشفت قبل الدفع`,
              headline,
              link,
            ]
          : [
              `${view.label}`,
              `${view.tasks} tasks · ${view.hours} of staff time freed (estimated) · ${view.caught} in errors caught before payment`,
              headline,
              link,
            ];
      await notifier().notify({
        tenantId: scope.tenantId,
        recipients: recipients.map((u) => ({ userId: u.id })),
        channels: rules.brief.channel === 'whatsapp' ? ['whatsapp'] : ['email'],
        kind: 'system',
        title: `Results · ${view.label}`,
        body: text.filter(Boolean).join('\n'),
        link: `/app/reports/${parsed.data.slug}`,
        whatsapp: {
          text: text.filter(Boolean).join('\n'),
          key: `report:${report.id}:${language}:${Date.now()}`,
        },
        traceId: scope.ctx.traceId,
      });
    }
    return { error: null, done: `Sent to ${recipients.map((u) => u.salutation ?? u.name).join(', ')}.` };
  },
);

export const writeReportAction = tracedAction(
  async (_prev: ReportActionState, formData: FormData): Promise<ReportActionState> => {
    const parsed = Period.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: 'Pick a period.' };
    const { user } = await requireAppUser('/app/reports');
    if (!hasAtLeast(user.role, 'manager')) return { error: 'Only a manager or the owner can do this.' };
    await queue().send('reports.compose', { kind: parsed.data.kind, start: parsed.data.start });
    revalidatePath('/app/reports');
    return { error: null, done: 'The Chief of Staff is writing it. It appears here in a minute.' };
  },
);
