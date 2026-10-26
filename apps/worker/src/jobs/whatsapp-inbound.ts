import { createHash } from 'node:crypto';
import { newTraceId } from '@marsa/core/trace';
import { routeInboundWhatsApp } from '@marsa/crew';
import { forTenant, systemContext, whatsappSystemRepo, type Db, type SystemDb } from '@marsa/db';
import {
  decryptCredentials,
  GraphWhatsAppMediaClient,
  type FileStorage,
  type WhatsAppInboundEvent,
  type WhatsAppMediaClient,
} from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// whatsapp.inbound (02 §3.1, §3.9): one message from the Cloud API webhook. The business number names the
// tenant; a photo, document or voice note is fetched into storage; then the same routing as the
// simulator (owner's reply to the brief, or the Customer Service Officer). Stored once by Meta's id, so a
// webhook delivered twice routes once.

export const WHATSAPP_INBOUND_JOB = 'whatsapp.inbound' satisfies JobName;

const Payload = z.object({
  event: z.object({
    phoneNumberId: z.string(),
    to: z.string().nullable(),
    messageId: z.string(),
    from: z.string(),
    fromName: z.string().nullable(),
    receivedAt: z.string(),
    text: z.string(),
    media: z
      .object({
        id: z.string(),
        mimeType: z.string(),
        filename: z.string(),
        kind: z.enum(['image', 'document', 'audio', 'video']),
      })
      .nullable(),
  }),
  traceId: z.string().optional(),
});

export interface WhatsAppInboundDeps {
  db: Db;
  system: () => SystemDb;
  storage: FileStorage;
  encryptionKey: string;
  log: Logger;
  send: (
    job: JobName,
    data: Record<string, unknown>,
    options?: { startAfterSeconds?: number },
  ) => Promise<unknown>;
  /** Tests: a fake media client instead of the Graph API. */
  mediaClient?: (accessToken: string) => WhatsAppMediaClient;
}

export function whatsappInboundJob(deps: WhatsAppInboundDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    const event: WhatsAppInboundEvent = { ...data.event, receivedAt: new Date(data.event.receivedAt) };
    const connection = await whatsappSystemRepo.connectionByPhoneNumberId(deps.system(), event.phoneNumberId);
    if (!connection) {
      deps.log.warn({ event: 'whatsapp.inbound.unknown_number', phoneNumberId: event.phoneNumberId });
      return;
    }
    const traceId = data.traceId ?? newTraceId();
    const scope = forTenant(deps.db, systemContext(connection.tenantId, traceId));
    const media = [];
    if (event.media) {
      const creds = connection.credentialsEncrypted
        ? decryptCredentials(deps.encryptionKey, connection.credentialsEncrypted)
        : {};
      const token = typeof creds.accessToken === 'string' ? creds.accessToken : null;
      if (!token) throw new Error('The WhatsApp connection has no access token to fetch media');
      const client = deps.mediaClient?.(token) ?? new GraphWhatsAppMediaClient({ accessToken: token });
      const file = await client.download(event.media.id);
      // Retried by the queue: Meta keeps the media for a while.
      if (!file.ok) throw new Error(file.error);
      const sha256 = createHash('sha256').update(file.value.bytes).digest('hex');
      const storageKey = `${connection.tenantId}/whatsapp/${sha256}`;
      await deps.storage.put(storageKey, file.value.bytes, file.value.mimeType);
      media.push({
        storageKey,
        filename: event.media.filename,
        mimeType: file.value.mimeType,
        sizeBytes: file.value.bytes.byteLength,
        sha256,
      });
    }
    const route = await routeInboundWhatsApp(
      {
        scope,
        send: (name, payload, options) =>
          deps.send(name, { ...payload, tenantId: connection.tenantId, traceId }, options),
      },
      {
        connectionId: connection.id,
        externalId: event.messageId,
        from: event.from,
        fromName: event.fromName,
        to:
          event.to ??
          (typeof connection.config.phoneNumber === 'string' ? connection.config.phoneNumber : ''),
        text: event.text,
        receivedAt: event.receivedAt,
        media,
      },
    );
    deps.log.info({ event: 'whatsapp.inbound.routed', route });
  };
}
