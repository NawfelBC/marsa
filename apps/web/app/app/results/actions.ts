'use server';

import { formatMoney } from '@marsa/core/format';
import { hasAtLeast } from '@marsa/core/roles';
import { tenantsRepo, writeAudit } from '@marsa/db';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow, env, notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { loadResults } from './load';

// "Send this to Mr. Khalid" (FEATURES-WOW §4): the owner is an internal recipient, so it goes through
// internalNotify (the notifier) by WhatsApp, as the owner's brief does; nothing here reaches outside.

const Input = z.object({ kind: z.enum(['week', 'month', 'all']) });

export const sendResultsToOwnerAction = tracedAction(
  async (kind: string): Promise<{ ok: boolean; message: string }> => {
    const parsed = Input.safeParse({ kind });
    if (!parsed.success) return { ok: false, message: 'Unknown period.' };
    const { user, scope } = await requireAppUser('/app/results');
    // As the weekly report: a manager or the owner decides what reaches the owner.
    if (!hasAtLeast(user.role, 'manager'))
      return { ok: false, message: 'Only a manager or the owner can send this.' };
    const [tenant, rules, now] = await Promise.all([
      tenantsRepo.getTenant(scope),
      tenantsRepo.getRules(scope),
      businessNow(scope),
    ]);
    const r = await loadResults(scope, {
      kind: parsed.data.kind,
      now,
      timeZone: tenant.timezone,
      rules,
      tenantCreatedAt: tenant.createdAt,
    });
    if (!r.owner) return { ok: false, message: 'There is no owner to send it to.' };
    const figures = [
      `${r.tasks.toLocaleString('en-US')} tasks handled by the crew`,
      `${formatMoney(r.overcharges, r.currency)} caught before payment`,
      r.reply.baseline
        ? `Median first reply ${r.reply.baseline.now}, down from ${r.reply.baseline.before} before Marsa`
        : null,
    ].filter((line): line is string => Boolean(line));
    const path = `/app/results?period=${parsed.data.kind}`;
    const text = [`Results · ${r.label}`, ...figures, `${env().APP_URL.replace(/\/$/, '')}${path}`].join(
      '\n',
    );
    await notifier().notify({
      tenantId: scope.tenantId,
      recipients: [{ userId: r.owner.id }],
      channels: ['whatsapp'],
      kind: 'system',
      title: `Results · ${r.label}`,
      body: text,
      link: path,
      // Without a WhatsApp number it arrives by email: one paragraph per figure, the button for the link.
      email: {
        subject: `Results · ${r.label}`,
        heading: `Results · ${r.label}`,
        paragraphs: figures,
        action: { label: 'Open results', url: path },
      },
      whatsapp: { text, key: `results:${parsed.data.kind}:${now.toISOString().slice(0, 13)}` },
      traceId: scope.ctx.traceId,
    });
    await writeAudit(scope, {
      action: 'results.sent',
      summary: `Results (${r.label}) sent to ${r.owner.name}`,
      subjectType: 'results',
      subjectId: parsed.data.kind,
    });
    return { ok: true, message: `Sent to ${r.owner.name} on WhatsApp.` };
  },
);
