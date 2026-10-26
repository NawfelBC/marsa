'use server';

import { documentsRepo, shipmentsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// The document viewer's two decisions (02 §2.6, §3.3): "Mark verified" confirms what was read, and "Not
// needed" waives a missing document with a reason (it is never chased again).

export interface DocumentActionState {
  error: string | null;
  done?: boolean;
}

const Ids = z.object({ ref: z.string().min(1).max(64), id: z.uuid() });

async function context(formData: FormData) {
  const parsed = Ids.safeParse({ ref: formData.get('ref'), id: formData.get('id') });
  if (!parsed.success) return null;
  const base = `/app/shipments/${encodeURIComponent(parsed.data.ref)}`;
  const { user, scope } = await requireAppUser(`${base}/documents/${parsed.data.id}`);
  // An operator viewing as this user confirms deciding as them (07 §4.8).
  if (user.operator && formData.get('operatorConfirmed') !== 'true') return 'confirm' as const;
  const shipment = await shipmentsRepo.getShipmentByRef(scope, parsed.data.ref);
  if (!shipment) return null;
  return { user, scope, shipment, id: parsed.data.id, base, now: await businessNow(scope) };
}

const refresh = (base: string, id: string) => {
  revalidatePath(base);
  revalidatePath(`${base}/documents/${id}`);
};

export const verifyDocumentAction = tracedAction(
  async (_prev: DocumentActionState, formData: FormData): Promise<DocumentActionState> => {
    const c = await context(formData);
    if (c === 'confirm') return { error: 'Confirm that you are deciding as this user.' };
    if (!c) return { error: 'This document could not be found.' };
    const page = await documentsRepo.documentPage(c.scope, c.shipment.id, c.id);
    if (!page?.document) return { error: 'This document could not be found.' };
    const ok = await documentsRepo.verifyDocument(c.scope, {
      shipmentId: c.shipment.id,
      documentId: page.document.id,
      userId: c.user.id,
      userName: c.user.name,
      now: c.now,
    });
    if (!ok) return { error: 'Only a document that was read can be verified.' };
    refresh(c.base, c.id);
    return { error: null, done: true };
  },
);

const Reason = z
  .string()
  .trim()
  .min(3, 'Say why it is not needed')
  .max(500, 'Keep the reason under 500 characters');

export const waiveRequirementAction = tracedAction(
  async (_prev: DocumentActionState, formData: FormData): Promise<DocumentActionState> => {
    const reason = Reason.safeParse(formData.get('reason') ?? '');
    if (!reason.success) return { error: reason.error.issues[0]?.message ?? 'Say why it is not needed' };
    const c = await context(formData);
    if (c === 'confirm') return { error: 'Confirm that you are deciding as this user.' };
    if (!c) return { error: 'This document could not be found.' };
    const ok = await documentsRepo.waiveRequirement(c.scope, {
      shipmentId: c.shipment.id,
      requirementId: c.id,
      reason: reason.data,
      userId: c.user.id,
      userName: c.user.name,
      now: c.now,
    });
    if (!ok) return { error: 'Only a missing document can be marked not needed.' };
    refresh(c.base, c.id);
    return { error: null, done: true };
  },
);
