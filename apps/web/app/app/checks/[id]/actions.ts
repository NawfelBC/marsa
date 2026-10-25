'use server';

import { approvalsRepo, documentsRepo, shipmentsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { tracedAction } from '@/lib/request-context';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

// "Mark B/L as correct" (02 §2.7): a person accepts the difference with a reason. The open mismatches
// are resolved as `accepted_difference`, the correction request is withdrawn, and the shipment's flag
// clears when no other blocker remains. Nothing is sent.

export interface AcceptState {
  error: string | null;
}

const Input = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(3, 'Say why the document is right (a few words).').max(500),
});

export const acceptDifferenceAction = tracedAction(
  async (_prev: AcceptState, formData: FormData): Promise<AcceptState> => {
    const parsed = Input.safeParse({ id: formData.get('id'), reason: formData.get('reason') });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    const { id, reason } = parsed.data;
    const { user, scope } = await requireAppUser(`/app/checks/${id}`);
    if (user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${user.name}.` };
    }
    const shipmentId = await documentsRepo.shipmentOfCheck(scope, id);
    if (!shipmentId) return { error: 'This check no longer exists.' };
    const now = await businessNow(scope);
    const open = (await documentsRepo.crossCheckRows(scope, shipmentId)).filter(
      (r) => r.status === 'open' && r.result === 'fail',
    );
    if (open.length === 0) return { error: 'Nothing is waiting here any more.' };
    await documentsRepo.acceptDifference(scope, {
      shipmentId,
      checkIds: open.map((r) => r.id),
      reason,
      userId: user.id,
      now,
    });
    for (const p of await documentsRepo.pendingMismatchApprovals(scope, shipmentId)) {
      await approvalsRepo.cancelApproval(
        scope,
        p.id,
        `${user.name} marked the document as correct: ${reason}`,
        now,
      );
    }
    const shipment = await shipmentsRepo.getShipment(scope, shipmentId);
    const etd = shipment?.etd && shipment.etd > now ? shipment.etd : null;
    await documentsRepo.applyMismatchFlag(scope, {
      shipmentId,
      openFails: 0,
      blocking: etd !== null && etd.getTime() - now.getTime() <= 48 * 3_600_000,
      now,
    });
    revalidatePath(`/app/checks/${id}`);
    redirect(`/app/checks/${id}?accepted=1`);
  },
);
