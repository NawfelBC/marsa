'use server';

import { documentDeadline } from '@marsa/core/shipments';
import { approvalsRepo, documentsRepo, shipmentsRepo } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { queue } from '@/lib/queue';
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
    // Only the mismatches the person saw (a mismatch raised since the page loaded is not accepted unseen).
    const seen = new Set(formData.getAll('checkId').map(String));
    const open = (await documentsRepo.crossCheckRows(scope, shipmentId)).filter(
      (r) => r.status === 'open' && r.result === 'fail' && seen.has(r.id),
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
    const remaining = (await documentsRepo.crossCheckRows(scope, shipmentId)).filter(
      (r) => r.status === 'open' && r.result === 'fail',
    ).length;
    await documentsRepo.applyMismatchFlag(scope, {
      shipmentId,
      openFails: remaining,
      blocking: shipment ? (documentDeadline(shipment, now)?.blocking ?? false) : false,
      now,
      hadOpenFails: true,
    });
    revalidatePath(`/app/checks/${id}`);
    redirect(`/app/checks/${id}?accepted=1`);
  },
);

// A person corrects a value the crew read (02 §3.2 edge case 12): it becomes the verified value, the
// crew remembers the correction for that document type and sender, and the check runs again.

export interface CorrectState {
  error: string | null;
}

const Correction = z.object({
  id: z.uuid(),
  documentId: z.uuid(),
  path: z.string().regex(/^[A-Za-z0-9.]{1,80}$/),
  value: z.string().trim().min(1, 'Type the value as the document shows it.').max(300),
  numeric: z.enum(['true', 'false']),
});

export const correctFieldAction = tracedAction(
  async (_prev: CorrectState, formData: FormData): Promise<CorrectState> => {
    const parsed = Correction.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the form.' };
    const { id, documentId, path, value, numeric } = parsed.data;
    const { user, scope } = await requireAppUser(`/app/checks/${id}`);
    if (user.operator && formData.get('operatorConfirmed') !== 'true') {
      return { error: `Confirm that you are deciding as ${user.name}.` };
    }
    let typed: string | number = value;
    if (numeric === 'true') {
      // "18,040", "18040 kg": the number, as the document prints it.
      const n = Number(value.replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(n) || !/\d/.test(value)) return { error: 'Type a number, e.g. 18,040.' };
      typed = n;
    }
    const shipmentId = await documentsRepo.shipmentOfCheck(scope, id);
    const doc = await documentsRepo.getDocument(scope, documentId);
    if (!shipmentId || doc?.shipmentId !== shipmentId)
      return { error: 'This document is not on this check.' };
    const result = await documentsRepo.correctField(scope, {
      documentId,
      path,
      value: typed,
      userId: user.id,
      now: await businessNow(scope),
    });
    if (!result.ok) return { error: 'This value can no longer be corrected.' };
    await queue().send(
      'shipment.check_documents',
      { shipmentId },
      { priority: 10, singletonKey: `check:${shipmentId}` },
    );
    revalidatePath(`/app/checks/${id}`);
    redirect(`/app/checks/${id}?corrected=1`);
  },
);
