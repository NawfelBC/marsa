'use server';

import { canEditSettings } from '@marsa/core/roles';
import { rateMemoryRepo, tenantsRepo, writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// Rates › Rate memory (M14, 02 §3.6b): a person confirms a remembered price (it becomes a rate on the
// "Rate memory (confirmed)" sheet) or dismisses it (never used again). Same rights as rate sheets.

export interface MemoryState {
  error: string | null;
  done?: string;
}

const Ids = z.array(z.uuid()).min(1).max(100);

async function editor(formData: FormData) {
  const { user, scope } = await requireAppUser('/app/settings/rate-sheets?tab=memory');
  if (!canEditSettings(user, 'sales'))
    return { user, scope, denied: 'Only the owner or a sales manager can confirm rates.' };
  if (user.operator && formData.get('operatorConfirmed') !== 'true')
    return { user, scope, denied: `Confirm that you are deciding as ${user.name}.` };
  return { user, scope, denied: null };
}

/** The ticked rows, or the one row whose button was pressed. */
function idsOf(formData: FormData) {
  const one = formData.get('one');
  return Ids.safeParse(one ? [one] : formData.getAll('id'));
}

export const confirmObservationsAction = tracedAction(
  async (_prev: MemoryState, formData: FormData): Promise<MemoryState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const ids = idsOf(formData);
    if (!ids.success) return { error: 'Tick the rates to confirm first.' };
    const [tenant, rules, now] = await Promise.all([
      tenantsRepo.getTenant(e.scope),
      tenantsRepo.getRules(e.scope),
      businessNow(e.scope),
    ]);
    let confirmed = 0;
    const refused: string[] = [];
    for (const id of new Set(ids.data)) {
      const r = await rateMemoryRepo.confirmRemembered(e.scope, id, {
        userId: e.user.id,
        now,
        timeZone: tenant.timezone,
        maxAgeDays: rules.pricing.rateMemory.maxAgeDays,
      });
      if (r.ok && !r.alreadyConfirmed) confirmed++;
      if (!r.ok)
        refused.push(
          r.reason === 'no_lane'
            ? 'a rate whose places are not known (add the UN/LOCODE in a rate sheet instead)'
            : r.reason === 'dismissed'
              ? 'a dismissed rate'
              : 'a rate that no longer exists',
        );
    }
    if (confirmed > 0)
      await writeAudit(e.scope, {
        action: 'rate_memory.confirmed',
        summary: `${e.user.name} confirmed ${confirmed} rate${confirmed === 1 ? '' : 's'} from rate memory`,
        subjectType: 'rate_observation',
        subjectId: ids.data[0]!,
        details: { ids: ids.data },
      });
    revalidatePath('/app/settings/rate-sheets');
    if (confirmed === 0 && refused.length)
      return { error: `Nothing confirmed: ${[...new Set(refused)].join('; ')}.` };
    return {
      error: null,
      done: `${confirmed} rate${confirmed === 1 ? '' : 's'} confirmed: the Pricing Officer prices with ${confirmed === 1 ? 'it' : 'them'} now.${refused.length ? ` Not confirmed: ${[...new Set(refused)].join('; ')}.` : ''}`,
    };
  },
);

export const dismissObservationsAction = tracedAction(
  async (_prev: MemoryState, formData: FormData): Promise<MemoryState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const ids = idsOf(formData);
    if (!ids.success) return { error: 'Tick the rates to dismiss first.' };
    let dismissed = 0;
    for (const id of new Set(ids.data)) if (await rateMemoryRepo.dismissObservation(e.scope, id)) dismissed++;
    if (dismissed > 0)
      await writeAudit(e.scope, {
        action: 'rate_memory.dismissed',
        summary: `${e.user.name} dismissed ${dismissed} rate${dismissed === 1 ? '' : 's'} from rate memory`,
        subjectType: 'rate_observation',
        subjectId: ids.data[0]!,
        details: { ids: ids.data },
      });
    revalidatePath('/app/settings/rate-sheets');
    return { error: null, done: `${dismissed} dismissed: never used for pricing.` };
  },
);

const MemorySettings = z.object({
  enabled: z.boolean(),
  backfillDays: z.coerce.number().int().min(1, 'At least 1 day').max(365, 'At most 365 days'),
  maxAgeDays: z.coerce.number().int().min(1, 'At least 1 day').max(365, 'At most 365 days'),
});

/** `pricing.rateMemory`: on or off, how far an import reads back, and how old a price may be to use. */
export const saveRateMemorySettingsAction = tracedAction(
  async (_prev: MemoryState, formData: FormData): Promise<MemoryState> => {
    const e = await editor(formData);
    if (e.denied) return { error: e.denied };
    const parsed = MemorySettings.safeParse({
      enabled: formData.get('enabled') === 'on',
      backfillDays: formData.get('backfillDays'),
      maxAgeDays: formData.get('maxAgeDays'),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Some values need a look.' };
    const result = await tenantsRepo.updateSettings(e.scope, { pricing: { rateMemory: parsed.data } });
    if (!result.ok) return { error: result.errors[0]?.message ?? 'Some values need a look.' };
    revalidatePath('/app/settings/rate-sheets');
    return { error: null, done: result.changes.length ? 'Saved.' : 'Nothing changed.' };
  },
);
