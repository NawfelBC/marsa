'use server';

import { createHash } from 'node:crypto';
import { newTraceId } from '@marsa/core/trace';
import { asOperator, forTenant, messagesRepo, opsRepo, systemContext, tenantsRepo } from '@marsa/db';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { clock, db, env, storage } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { receiveWhatsApp } from '@/lib/whatsapp-inbound';

// The simulator's controls (09 §3.4, §3.8): type as a contact (through the same inbound path real
// WhatsApp uses) and "Send brief now". Demo tenants only, operators only, every use audited.

export interface SimState {
  error: string | null;
  done?: string;
}

/** The operator and the demo tenant the form names, or null when it is not a demo tenant. */
async function demoTenant(tenantId: unknown) {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const parsed = z.uuid().safeParse(tenantId);
  if (!parsed.success) return null;
  const tenant = (await opsRepo.listTenantsForOps(op)).find((t) => t.id === parsed.data && t.isDemo);
  return tenant ? { operator, op, tenant } : null;
}

const Inbound = z.object({
  number: z.string().regex(/^\+?[\d ]{6,20}$/),
  text: z.string().trim().max(1000, 'Keep it under 1,000 characters.'),
  media: z.enum(['voice']).optional(),
});

/** A few bytes standing in for a voice note: only its type matters to the crew. */
const VOICE_NOTE = new TextEncoder().encode('OggS marsa simulated voice note');

export const simulateInboundAction = tracedAction(
  async (_prev: SimState, formData: FormData): Promise<SimState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx) return { error: 'The simulator works for demo tenants only.' };
    const parsed = Inbound.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Type a message.' };
    if (!parsed.data.media && !parsed.data.text) return { error: 'Type a message.' };
    const scope = forTenant(db(), systemContext(ctx.tenant.id, currentTraceId()));
    const [sim] = (await messagesRepo.connectionsOf(scope, ['whatsapp_simulator'])).filter(
      (c) => c.status === 'connected',
    );
    if (!sim) return { error: 'The WhatsApp simulator is not connected for this tenant.' };
    const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
    const media = [];
    if (parsed.data.media === 'voice') {
      const storageKey = `${ctx.tenant.id}/whatsapp/${newTraceId()}.ogg`;
      await storage().put(storageKey, VOICE_NOTE, 'audio/ogg');
      media.push({
        storageKey,
        filename: 'voice-note.ogg',
        mimeType: 'audio/ogg',
        sizeBytes: VOICE_NOTE.byteLength,
        sha256: createHash('sha256').update(storageKey).digest('hex'),
      });
    }
    const route = await receiveWhatsApp(scope, {
      connectionId: sim.id,
      externalId: `sim-in:${newTraceId()}`,
      from: parsed.data.number,
      fromName: null,
      to: typeof sim.config.phoneNumber === 'string' ? sim.config.phoneNumber : '',
      text: parsed.data.media === 'voice' ? '' : parsed.data.text,
      receivedAt: now,
      media,
    });
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'demo.whatsapp_inbound',
      summary: `${ctx.operator.name} sent a simulated WhatsApp message from ${parsed.data.number}`,
      details: { route },
    });
    revalidatePath('/ops/demo/whatsapp');
    return { error: null, done: route === 'owner_reply' ? 'The Chief of Staff is reading it.' : 'Received.' };
  },
);

export const sendBriefNowAction = tracedAction(
  async (_prev: SimState, formData: FormData): Promise<SimState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx) return { error: 'Send brief now works for demo tenants only.' };
    // The job's tenant comes from the context (never from the payload).
    await runWithContext({ tenantId: ctx.tenant.id }, () =>
      queue().send('brief.compose_and_send', { demoNow: true }),
    );
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'demo.brief_now',
      summary: `${ctx.operator.name} asked for the morning brief now (once-a-day guard ignored)`,
    });
    revalidatePath('/ops/demo/whatsapp');
    return { error: null, done: 'The Chief of Staff is writing the brief.' };
  },
);
