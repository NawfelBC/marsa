import { err, ok } from '@marsa/core/result';
import { httpError, type WhatsAppSender } from './types';

// WhatsApp Cloud API text messages (04 §8). Outside the 24-hour customer window only templates are
// allowed; Meta answers 131047 then, reported as rejected.

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  baseUrl?: string;
}

export class WhatsAppCloudAdapter implements WhatsAppSender {
  readonly adapter = 'whatsapp/cloud';
  constructor(private readonly config: WhatsAppCloudConfig) {}

  async sendText(to: string, text: string, _idempotencyKey: string) {
    const base = this.config.baseUrl ?? 'https://graph.facebook.com/v21.0';
    try {
      const res = await fetch(`${base}/${encodeURIComponent(this.config.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.config.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: to.replace(/^\+/, ''),
          type: 'text',
          text: { body: text },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const raw = await res.text();
      if (!res.ok) return err(httpError('WhatsApp', res.status, raw));
      const id = (JSON.parse(raw) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id;
      if (!id)
        return err({
          kind: 'unavailable' as const,
          message: 'WhatsApp returned no message id',
          retryable: true,
        });
      return ok({ externalId: id, messageId: null });
    } catch (e) {
      return err({
        kind: 'unavailable' as const,
        message: e instanceof Error ? e.message : 'WhatsApp unreachable',
        retryable: true,
      });
    }
  }
}
