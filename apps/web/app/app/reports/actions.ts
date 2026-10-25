'use server';

import { hasAtLeast } from '@marsa/core/roles';
import { parsePeriod } from '@marsa/core/reports';
import { sendReportToOwner } from '@marsa/crew';
import { reportsRepo, tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { env, notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// The Reports page's actions (02 §2.12): send the report to the owner on WhatsApp (an internal send
// through internalNotify, in the languages the owner chose, D30) and write a period's report now.

export interface ReportActionState {
  error: string | null;
  done?: string;
}

// The period must be a real one (a Monday, or the 1st) and the slug must name it.
const Period = z
  .object({
    kind: z.enum(['week', 'month']),
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slug: z.string().regex(/^\d{4}-(W\d{2}|\d{2})$/),
  })
  .refine((p) => {
    const named = parsePeriod(p.slug);
    return named !== null && named.kind === p.kind && named.start === p.start;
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
    const [report, rules, tenant] = await Promise.all([
      reportsRepo.getReport(scope, { periodKind: parsed.data.kind, periodStart: parsed.data.start }),
      tenantsRepo.getRules(scope),
      tenantsRepo.getTenant(scope),
    ]);
    if (!report) return { error: 'This report has not been written yet.' };
    const sent = await sendReportToOwner(
      { scope, notifier: notifier(), rules, appUrl: env().APP_URL, currency: tenant.currency },
      // One send per minute per report: a double click reaches the same message.
      { report, key: `report:${report.id}:manual:${Math.floor(Date.now() / 60_000)}` },
    );
    if (!sent.ok) return { error: sent.error };
    return { error: null, done: `Sent to ${sent.sentTo.join(', ')}.` };
  },
);
export const writeReportAction = tracedAction(
  async (_prev: ReportActionState, formData: FormData): Promise<ReportActionState> => {
    const parsed = Period.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: 'Pick a period.' };
    const { user, scope } = await requireAppUser('/app/reports');
    if (!hasAtLeast(user.role, 'manager')) return { error: 'Only a manager or the owner can do this.' };
    await queue().send(
      'reports.compose',
      { kind: parsed.data.kind, start: parsed.data.start },
      // A double click writes it once.
      {
        singletonKey: `report:${scope.tenantId}:${parsed.data.kind}:${parsed.data.start}`,
        singletonSeconds: 120,
      },
    );
    revalidatePath('/app/reports');
    return { error: null, done: 'The Chief of Staff is writing it. It appears here in a minute.' };
  },
);
