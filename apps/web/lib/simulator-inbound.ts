import 'server-only';
import { createHash } from 'node:crypto';
import { newTraceId } from '@marsa/core/trace';
import { messagesRepo, tenantsRepo, type TenantDb } from '@marsa/db';
import { z } from 'zod';
import { clock, env, storage } from './server';
import { receiveWhatsApp, type InboundRoute } from './whatsapp-inbound';

// Typing in the WhatsApp simulator (09 §3.8), from the operator's page or the kiosk link: the message
// arrives at the demo number through the same inbound path real WhatsApp uses.

export const SimInbound = z.object({
  number: z.string().regex(/^\+?[\d ]{6,20}$/),
  text: z.string().trim().max(1000, 'Keep it under 1,000 characters.'),
  media: z.enum(['voice']).optional(),
});

/** A few bytes standing in for a voice note: only its type matters to the crew. */
const VOICE_NOTE = new TextEncoder().encode('OggS marsa simulated voice note');

export async function simulateInbound(
  scope: TenantDb,
  formData: FormData,
): Promise<{ error: string } | { error: null; route: InboundRoute; number: string }> {
  const parsed = SimInbound.safeParse({
    number: formData.get('number'),
    text: formData.get('text') ?? '',
    media: formData.get('media') || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Type a message.' };
  if (!parsed.data.media && !parsed.data.text) return { error: 'Type a message.' };
  const [sim] = (await messagesRepo.connectionsOf(scope, ['whatsapp_simulator'])).filter(
    (c) => c.status === 'connected',
  );
  if (!sim) return { error: 'The WhatsApp simulator is not connected for this tenant.' };
  const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
  const media = [];
  if (parsed.data.media === 'voice') {
    const storageKey = `${scope.tenantId}/whatsapp/${newTraceId()}.ogg`;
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
  return { error: null, route, number: parsed.data.number };
}
