'use server';

import { tenantsRepo, usersRepo } from '@marsa/db';
import { runWithContext } from '@marsa/observability';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';
import { saveSection } from '../_components/save';
import { WEEKDAYS } from './_lib/weekdays';
import type { SectionState } from '../_components/section-state';

// Settings › Owner's brief (02 §2.11 `brief`): when the morning brief goes out, to whom, on which channel,
// the weekly report's languages; and "Send me a test", composed now and sent only to the person asking
// (internalNotify, D4).

export const saveBriefAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> => {
    const { scope } = await requireAppUser('/app/settings/brief');
    const team = (await usersRepo.listUsers(scope)).filter((u) => u.isActive && u.role !== 'operator');
    const fields = [
      'enabled',
      'time',
      'channel',
      'weeklyReportDay',
      ...WEEKDAYS.map((d) => `day.${d}`),
      'lang.en',
      'lang.ar',
      ...team.map((u) => `recipient.${u.id}`),
    ];
    return saveSection(formData, {
      path: '/app/settings/brief',
      department: 'management',
      denied: 'Only the owner or a manager in management can change the brief.',
      fields,
      prefix: 'brief.',
      done: 'Saved. The next brief follows it.',
      build: (v) => {
        const days = WEEKDAYS.filter((d) => v[`day.${d}`] === 'on');
        const languages = (['en', 'ar'] as const).filter((l) => v[`lang.${l}`] === 'on');
        const recipients = team.filter((u) => v[`recipient.${u.id}`] === 'on').map((u) => u.id);
        const errors: Record<string, string> = {};
        if (!/^\d{2}:\d{2}$/.test(v.time ?? '')) errors.time = 'A time like 07:30.';
        if (days.length === 0) errors.days = 'Pick at least one day.';
        if (languages.length === 0) errors.weeklyReportLanguages = 'Pick at least one language.';
        if (recipients.length > 5) errors.recipients = 'At most five people get the brief.';
        if (Object.keys(errors).length) return { fieldErrors: errors };
        return {
          patch: {
            brief: {
              enabled: v.enabled === 'on',
              time: v.time,
              days,
              channel: v.channel === 'email' ? 'email' : 'whatsapp',
              recipients,
              weeklyReportLanguages: languages,
              weeklyReportDay: v.weeklyReportDay,
            },
          },
          replace: ['brief.days', 'brief.recipients', 'brief.weeklyReportLanguages'],
        };
      },
    });
  },
);

/** "Send me a test": today's brief now, to the person asking only. */
export const sendTestBriefAction = tracedAction(async (_prev: SectionState): Promise<SectionState> => {
  const { user, scope } = await requireAppUser('/app/settings/brief');
  if (user.operator) return { error: 'A test goes to the person asking: view as them is not enough.' };
  const [me, rules] = await Promise.all([usersRepo.getUser(scope, user.id), tenantsRepo.getRules(scope)]);
  if (rules.brief.channel === 'whatsapp' && !me?.whatsappPhone)
    return { error: 'Add your WhatsApp number in Your profile first.' };
  await runWithContext({ tenantId: scope.tenantId }, () =>
    queue().send('brief.compose_and_send', { testFor: user.id }),
  );
  return { error: null, done: 'The Chief of Staff is writing your test brief: it arrives in a minute.' };
});
