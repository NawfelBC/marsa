'use server';

import { mentionedUsers } from '@marsa/core/mentions';
import { shipmentsRepo, tenantsRepo, usersRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow, logger, notifier } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// "Check money now" (02 §3.10 trigger "on demand"): the Cost Controller looks at this one shipment in
// the worker, the same review as the daily scan. Only people who may see the money may ask for it.

export interface MoneyCheckState {
  error: string | null;
  done?: boolean;
}

const Input = z.object({ ref: z.string().min(1).max(64) });

export const checkMoneyAction = tracedAction(
  async (_prev: MoneyCheckState, formData: FormData): Promise<MoneyCheckState> => {
    const parsed = Input.safeParse({ ref: formData.get('ref') });
    if (!parsed.success) return { error: 'This shipment could not be found.' };
    const { user, scope } = await requireAppUser(`/app/shipments/${encodeURIComponent(parsed.data.ref)}`);
    const rules = await tenantsRepo.getRules(scope);
    if (
      !rules.display.showFinancialsToOperations &&
      user.role === 'staff' &&
      user.department === 'operations'
    )
      return { error: 'Only finance and managers can check the money on a shipment.' };
    const shipment = await shipmentsRepo.getShipmentByRef(scope, parsed.data.ref);
    if (!shipment) return { error: 'This shipment could not be found.' };
    // A double click queues one look: the tenant and trace come from the request context.
    await queue().send(
      'margin.scan_closing',
      { shipmentId: shipment.id },
      { priority: 10, singletonKey: `margin:${shipment.id}`, singletonSeconds: 30 },
    );
    return { error: null, done: true };
  },
);

export interface NoteState {
  error: string | null;
  /** Bumped on each saved note, so the form clears. */
  saved?: number;
}

const Note = z.object({
  ref: z.string().min(1).max(64),
  body: z.string().trim().min(1, 'Write the note first').max(2_000, 'Keep the note under 2,000 characters'),
});

/**
 * A note on the shipment's timeline (02 §2.13); everyone it @mentions gets a notification. The operator
 * acting as a user writes as that user, like every other action (the audit keeps both).
 */
export const addNoteAction = tracedAction(async (prev: NoteState, formData: FormData): Promise<NoteState> => {
  const parsed = Note.safeParse({ ref: formData.get('ref'), body: formData.get('body') });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'The note could not be saved.' };
  const path = `/app/shipments/${encodeURIComponent(parsed.data.ref)}`;
  const { user, scope } = await requireAppUser(path);
  const shipment = await shipmentsRepo.getShipmentByRef(scope, parsed.data.ref);
  if (!shipment) return { error: 'This shipment could not be found.' };
  const now = await businessNow(scope);
  await shipmentsRepo.addNote(scope, {
    shipmentId: shipment.id,
    body: parsed.data.body,
    userId: user.id,
    userName: user.name,
    now,
  });
  const team = (await usersRepo.listUsers(scope)).filter((u) => u.isActive && u.role !== 'operator');
  const mentioned = mentionedUsers(parsed.data.body, team).filter((id) => id !== user.id);
  if (mentioned.length > 0) {
    // The note is saved; a notification that fails is logged, never a lost note.
    await notifier()
      .notify({
        tenantId: scope.tenantId,
        recipients: mentioned.map((userId) => ({ userId })),
        channels: ['in_app'],
        kind: 'mention',
        title: `${user.name} mentioned you on ${shipment.ref}`,
        body: parsed.data.body.slice(0, 200),
        link: `${path}/activity`,
        traceId: scope.ctx.traceId,
      })
      .catch((err: unknown) => logger().warn({ event: 'note.mention_failed', err }));
  }
  revalidatePath(path);
  revalidatePath(`${path}/activity`);
  return { error: null, saved: (prev.saved ?? 0) + 1 };
});
