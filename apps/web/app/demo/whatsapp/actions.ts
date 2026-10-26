'use server';

import { writeAudit } from '@marsa/db';
import { revalidatePath } from 'next/cache';
import { kioskScope } from '@/lib/kiosk';
import { allow } from '@/lib/rate-limit';
import { tracedAction } from '@/lib/request-context';
import { simulateInbound } from '@/lib/simulator-inbound';
import type { SimState } from '@/app/ops/demo/whatsapp/actions';

/** Typing on the kiosk phone (09 §3.8): the same inbound path, authorised by the link, audited. */
export const kioskInboundAction = tracedAction(
  async (_prev: SimState, formData: FormData): Promise<SimState> => {
    const scope = await kioskScope(formData.get('k'));
    if (!scope) return { error: 'This kiosk link has expired. Ask for a new one.' };
    if (!allow('kiosk', String(formData.get('k')))) return { error: 'Slow down a little, then send again.' };
    const sent = await simulateInbound(scope, formData);
    if (sent.error !== null) return { error: sent.error };
    await writeAudit(scope, {
      action: 'demo.whatsapp_inbound',
      summary: `A simulated WhatsApp message from ${sent.number} (kiosk link)`,
      details: { route: sent.route, kiosk: true },
    });
    revalidatePath('/demo/whatsapp');
    return { error: null, done: 'Received.' };
  },
);
