'use server';

import { canEditSettings } from '@marsa/core/roles';
import { tenantsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import type { SectionState } from '../_components/section-state';

// Settings › Crew (02 §2.11): the Operations Coordinator's own settings, the senders it ignores and the
// free-mail domains that never identify a company (02 §3.1). Modes are switched on each crew page (D9).

const lines = (text: string) =>
  [
    ...new Set(
      text
        .split(/[\n,]/)
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, 200);
const SENDER = /^(@[a-z0-9.-]+\.[a-z]{2,}|[^\s@]+@[a-z0-9.-]+\.[a-z]{2,})$/;
const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/;

export const saveCoordinatorAction = tracedAction(
  async (_prev: SectionState, formData: FormData): Promise<SectionState> => {
    const { user, scope } = await requireAppUser('/app/settings/crew');
    if (!user.operator && !canEditSettings(user, 'operations'))
      return { error: 'Only the owner or an operations manager can change this.' };
    if (user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are changing this as ${user.name}.` };
    const submitted = {
      ignoreSenders: String(formData.get('ignoreSenders') ?? ''),
      freeMailDomains: String(formData.get('freeMailDomains') ?? ''),
    };
    const ignore = lines(submitted.ignoreSenders);
    const domains = lines(submitted.freeMailDomains).map((d) => d.replace(/^@/, ''));
    const badSender = ignore.find((s) => !SENDER.test(s));
    const badDomain = domains.find((d) => !DOMAIN.test(d));
    if (badSender || badDomain) {
      return {
        error: 'Some values need a look.',
        fieldErrors: {
          ...(badSender ? { ignoreSenders: `"${badSender}" is not an address or @domain` } : {}),
          ...(badDomain ? { freeMailDomains: `"${badDomain}" is not a domain` } : {}),
        },
        submitted,
      };
    }
    const current = await tenantsRepo.crewSettings(scope, 'operations_coordinator');
    const saved = await tenantsRepo.setCrewSettings(scope, {
      roleKey: 'operations_coordinator',
      settings: { ...current, ignoreSenders: ignore, freeMailDomains: domains },
      summary: `${user.name} changed the Operations Coordinator's ignored senders (${ignore.length}) and free-mail domains (${domains.length})`,
      now: await businessNow(scope),
    });
    if (!saved) return { error: 'The Operations Coordinator is not set up for this company.' };
    revalidatePath('/app/settings/crew');
    return { error: null, done: 'Saved. The next email is sorted with it.' };
  },
);
