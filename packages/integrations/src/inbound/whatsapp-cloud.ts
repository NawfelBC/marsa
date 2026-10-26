import { createHmac, timingSafeEqual } from 'node:crypto';
import { err, ok, type Result } from '@marsa/core/result';
import { z } from 'zod';

// WhatsApp Cloud API webhooks (02 §3.1, §3.9; 04 §4): Meta signs each POST with the app secret
// (X-Hub-Signature-256), verifies the subscription with the verify token, and sends messages and
// delivery statuses in one envelope. Only messages are routed; statuses are not needed yet.

/** `sha256=<hex>` over the raw body with the app secret; constant-time comparison. */
export function verifyWhatsAppSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=') || !appSecret) return false;
  const given = Buffer.from(header.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const Media = z.object({
  id: z.string(),
  mime_type: z.string().optional(),
  filename: z.string().optional(),
  caption: z.string().optional(),
});
const Message = z.object({
  id: z.string().min(1).max(200),
  from: z.string().min(4).max(30),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: Media.optional(),
  document: Media.optional(),
  audio: Media.optional(),
  video: Media.optional(),
});
const Envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          value: z.object({
            metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }),
            contacts: z
              .array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() }))
              .optional(),
            messages: z.array(z.unknown()).optional(),
          }),
        }),
      ),
    }),
  ),
});

export interface WhatsAppInboundEvent {
  phoneNumberId: string;
  /** The business number customers wrote to. */
  to: string | null;
  messageId: string;
  /** E.164 with a plus. */
  from: string;
  fromName: string | null;
  receivedAt: Date;
  text: string;
  media: {
    id: string;
    mimeType: string;
    filename: string;
    kind: 'image' | 'document' | 'audio' | 'video';
  } | null;
}

/** The messages in a webhook body; anything malformed is left out (Meta retries only on errors). */
export function parseWhatsAppWebhook(body: unknown): WhatsAppInboundEvent[] {
  const envelope = Envelope.safeParse(body);
  if (!envelope.success) return [];
  const out: WhatsAppInboundEvent[] = [];
  for (const entry of envelope.data.entry)
    for (const change of entry.changes) {
      const value = change.value;
      for (const raw of value.messages ?? []) {
        const m = Message.safeParse(raw);
        if (!m.success) continue;
        const kind = (['image', 'document', 'audio', 'video'] as const).find((k) => m.data[k]);
        const media = kind ? m.data[kind]! : null;
        const name = value.contacts?.find((c) => c.wa_id === m.data.from)?.profile?.name ?? null;
        out.push({
          phoneNumberId: value.metadata.phone_number_id,
          to: value.metadata.display_phone_number
            ? `+${value.metadata.display_phone_number.replace(/\D/g, '')}`
            : null,
          messageId: m.data.id,
          from: `+${m.data.from.replace(/\D/g, '')}`,
          fromName: name,
          receivedAt: new Date(Number(m.data.timestamp) * 1000),
          text: m.data.text?.body ?? media?.caption ?? '',
          media:
            kind && media
              ? {
                  id: media.id,
                  mimeType: media.mime_type ?? 'application/octet-stream',
                  filename: media.filename ?? `${kind}-${m.data.id.slice(-8)}`,
                  kind,
                }
              : null,
        });
      }
    }
  return out;
}

/** Fetches an inbound media file (a photo of a document, a voice note) by its id. */
export interface WhatsAppMediaClient {
  download(mediaId: string): Promise<Result<{ bytes: Uint8Array; mimeType: string }, string>>;
}

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

/** Graph API: the media id gives a short-lived URL, fetched with the same token. */
export class GraphWhatsAppMediaClient implements WhatsAppMediaClient {
  constructor(private readonly config: { accessToken: string; baseUrl?: string }) {}

  async download(mediaId: string): Promise<Result<{ bytes: Uint8Array; mimeType: string }, string>> {
    const base = this.config.baseUrl ?? 'https://graph.facebook.com/v21.0';
    const auth = { authorization: `Bearer ${this.config.accessToken}` };
    try {
      const meta = await fetch(`${base}/${encodeURIComponent(mediaId)}`, { headers: auth });
      if (!meta.ok) return err(`WhatsApp media ${meta.status}`);
      const info = (await meta.json()) as { url?: unknown; mime_type?: unknown; file_size?: unknown };
      if (typeof info.url !== 'string') return err('WhatsApp media has no URL');
      if (typeof info.file_size === 'number' && info.file_size > MAX_MEDIA_BYTES)
        return err('WhatsApp media too large');
      const file = await fetch(info.url, { headers: auth });
      if (!file.ok) return err(`WhatsApp media download ${file.status}`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > MAX_MEDIA_BYTES) return err('WhatsApp media too large');
      return ok({
        bytes,
        mimeType: typeof info.mime_type === 'string' ? info.mime_type : 'application/octet-stream',
      });
    } catch (e) {
      return err(e instanceof Error ? e.message : 'WhatsApp media download failed');
    }
  }
}

/** Tests and demos: media by id from a map. */
export class FakeWhatsAppMediaClient implements WhatsAppMediaClient {
  constructor(private readonly files: Record<string, { bytes: Uint8Array; mimeType: string }> = {}) {}
  async download(mediaId: string) {
    const f = this.files[mediaId];
    return f ? ok(f) : err(`No media ${mediaId}`);
  }
}
