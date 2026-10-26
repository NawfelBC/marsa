'use server';

import { shipmentsRepo, tenantsRepo } from '@marsa/db';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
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
