'use server';

import { MAILBOX_PURPOSES } from '@marsa/core/enums';
import { canEditSettings, canManageTeam } from '@marsa/core/roles';
import { mailSyncRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { startMailboxImport } from '@/lib/imports';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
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

export interface ImportState {
  error: string | null;
  done?: string;
}

/** "Read the last 90 days" of a connected mailbox (M14): Inbox and Sent Items, read for rate memory only. */
export const startBackfillAction = tracedAction(
  async (_prev: ImportState, formData: FormData): Promise<ImportState> => {
    const { user, scope } = await requireAppUser('/app/settings/connections');
    if (!canEditSettings(user, 'sales'))
      return { error: 'Only the owner or a sales manager can import past emails.' };
    if (user.operator && formData.get('operatorConfirmed') !== 'true')
      return { error: `Confirm that you are acting as ${user.name}.` };
    const id = z.uuid().safeParse(formData.get('mailboxId'));
    if (!id.success) return { error: 'Pick a mailbox.' };
    const row = await mailSyncRepo.mailboxForSync(scope, id.data);
    if (!row || (row.connection.kind !== 'outlook' && row.connection.kind !== 'gmail'))
      return {
        error: 'Only a connected Microsoft 365 or Gmail mailbox can be read. Upload an export instead.',
      };
    if (row.connection.status !== 'connected') return { error: 'Reconnect the mailbox first.' };
    const started = await startMailboxImport(scope, {
      mailboxId: row.mailbox.id,
      connectionId: row.connection.id,
      kind: row.connection.kind,
      userId: user.id,
      now: await businessNow(scope),
    });
    if (!started.ok) return { error: started.error };
    revalidatePath('/app/settings/connections');
    return { error: null, done: `Reading ${row.mailbox.address}: progress shows below.` };
  },
);
