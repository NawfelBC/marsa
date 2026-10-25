'use server';

import { MAILBOX_PURPOSES } from '@marsa/core/enums';
import { canManageTeam } from '@marsa/core/roles';
import { mailSyncRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { requireAppUser } from '@/lib/session';

// Settings › Connections (02 §2.11 `connections`, M5 part): owners add and pause mailboxes. Every action
// re-checks the role on the server.

export interface MailboxFormState {
  ok: boolean;
  message: string | null;
  fieldErrors?: Record<string, string>;
}

async function requireOwner() {
  const ctx = await requireAppUser('/app/settings/connections');
  if (!canManageTeam(ctx.user)) notFound();
  return ctx;
}

const AddInput = z.object({
  address: z.string().trim().toLowerCase().email('Enter the mailbox address, like quotes@yourcompany.ae.'),
  purpose: z.enum(MAILBOX_PURPOSES, { message: 'Pick what this mailbox is for.' }),
});

export const addMailboxAction = tracedAction(
  async (_prev: MailboxFormState, formData: FormData): Promise<MailboxFormState> => {
    const { scope } = await requireOwner();
    const parsed = AddInput.safeParse({ address: formData.get('address'), purpose: formData.get('purpose') });
    if (!parsed.success) {
      return {
        ok: false,
        message: null,
        fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
      };
    }
    const result = await mailSyncRepo.addMailbox(scope, { kind: 'outlook', ...parsed.data });
    if (!result.ok) {
      return {
        ok: false,
        message:
          result.reason === 'duplicate'
            ? 'This mailbox is already connected.'
            : result.reason === 'domain'
              ? 'This address is not on one of your Microsoft 365 domains.'
              : 'Connect Microsoft 365 first.',
      };
    }
    revalidatePath('/app/settings/connections');
    return { ok: true, message: `${parsed.data.address} is connected. New emails arrive within 2 minutes.` };
  },
);

export const setMailboxActiveAction = tracedAction(
  async (_prev: MailboxFormState, formData: FormData): Promise<MailboxFormState> => {
    const { scope } = await requireOwner();
    const id = z.uuid().safeParse(formData.get('id'));
    if (!id.success) return { ok: false, message: 'This mailbox no longer exists.' };
    const active = formData.get('active') === 'true';
    if (!(await mailSyncRepo.setMailboxActive(scope, id.data, active))) {
      return { ok: false, message: 'This mailbox no longer exists.' };
    }
    revalidatePath('/app/settings/connections');
    return { ok: true, message: active ? 'Reading this mailbox again.' : 'Paused. Stored emails stay.' };
  },
);
