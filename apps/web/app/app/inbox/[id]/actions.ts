'use server';

import { inboxRepo, shipmentsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';
import { inboxHref, parseInboxQuery } from '../_lib/list-query';

// A person places an email (02 §3.1, needs review; M2 note: relinking): link or relink it to a
// shipment (a memory example for the crew), mark it as not about a shipment, or try the crew again
// after an AI outage. Any signed-in user may sort email: linking sends nothing.

export interface LinkState {
  ok: boolean;
  message: string | null;
}

const Id = z.uuid();

/** The inbox view the form was sent from (parsed: only a known view, never a free URL). */
const viewOf = (formData: FormData) =>
  parseInboxQuery({ view: String(formData.get('view') ?? '') || undefined });

export const linkEmailAction = tracedAction(
  async (_prev: LinkState, formData: FormData): Promise<LinkState> => {
    const { user, scope } = await requireAppUser('/app/inbox');
    const id = Id.safeParse(formData.get('id'));
    if (!id.success) return { ok: false, message: 'This email no longer exists.' };
    const chosen = String(formData.get('shipmentId') ?? '');
    const typed = String(formData.get('ref') ?? '').trim();
    let shipmentId: string | null = Id.safeParse(chosen).success ? chosen : null;
    if (!shipmentId && typed) {
      const found = await shipmentsRepo.getShipmentByRef(scope, typed.toUpperCase());
      if (!found) return { ok: false, message: `No shipment ${typed.toUpperCase()}.` };
      shipmentId = found.id;
    }
    if (!shipmentId) return { ok: false, message: 'Pick a shipment or type its reference.' };
    const linked = await inboxRepo.linkManually(scope, {
      messageId: id.data,
      shipmentId,
      userId: user.id,
      now: await businessNow(scope),
    });
    if (!linked) return { ok: false, message: 'This email or shipment no longer exists.' };
    revalidatePath('/app/inbox');
    const page = inboxHref(viewOf(formData), { id: id.data });
    redirect(`${page}${page.includes('?') ? '&' : '?'}linked=1`);
  },
);

export const dismissEmailAction = tracedAction(
  async (_prev: LinkState, formData: FormData): Promise<LinkState> => {
    const { scope } = await requireAppUser('/app/inbox');
    const id = Id.safeParse(formData.get('id'));
    if (!id.success || !(await inboxRepo.dismissReview(scope, id.data))) {
      return { ok: false, message: 'This email was already sorted.' };
    }
    revalidatePath('/app/inbox');
    // Back to the list it was sorted from, where it no longer waits.
    const query = viewOf(formData);
    redirect(inboxHref({ view: query.view === 'all' ? 'review' : query.view, page: 1 }));
  },
);

export const retryEmailAction = tracedAction(
  async (_prev: LinkState, formData: FormData): Promise<LinkState> => {
    const { scope } = await requireAppUser('/app/inbox');
    const id = Id.safeParse(formData.get('id'));
    if (!id.success) return { ok: false, message: 'This email no longer exists.' };
    const m = await inboxRepo.messageDetail(scope, id.data);
    if (!m || m.status !== 'new') return { ok: false, message: 'This email is not waiting for the AI.' };
    await queue().send('message.received', { messageId: id.data });
    return { ok: true, message: 'Sent back to the Operations Coordinator.' };
  },
);
