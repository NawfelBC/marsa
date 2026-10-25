import { err, ok } from '@marsa/core/result';
import { httpError, type WhatsAppSender, type WhatsAppTemplate } from './types';

// WhatsApp Cloud API text messages (04 §8). Outside the 24-hour customer window only templates are
// allowed; Meta answers 131047 then, reported as rejected. The API has no idempotency key and no way to
// look up what was sent, so an unclear outcome (a timeout, a 200 without a message id) is final: a
// person checks WhatsApp and decides on Retry, rather than the customer getting the message twice.
// Errors before the request left (DNS, refused connection) are safe to retry.

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH']);

function causeCode(e: unknown): string | null {
  const cause = (e as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' ? cause.code : null;
}

const UNCLEAR = 'WhatsApp did not confirm the message: check the chat before retrying, it may have arrived';

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  baseUrl?: string;
}

export class WhatsAppCloudAdapter implements WhatsAppSender {
  readonly adapter = 'whatsapp/cloud';
  constructor(private readonly config: WhatsAppCloudConfig) {}

  async sendText(to: string, text: string, _idempotencyKey: string) {
    return this.post({
      messaging_product: 'whatsapp',
      to: to.replace(/^\+/, ''),
      type: 'text',
      text: { body: text },
    });
  }

  /** A pre-approved template with its body variables in order (D25: single-line values). */
  async sendTemplate(to: string, template: WhatsAppTemplate, _rendered: string, _idempotencyKey: string) {
    return this.post({
      messaging_product: 'whatsapp',
      to: to.replace(/^\+/, ''),
      type: 'template',
      template: {
        name: template.name,
        language: { code: template.language },
        components: [{ type: 'body', parameters: template.params.map((text) => ({ type: 'text', text })) }],
      },
    });
  }

  private async post(payload: Record<string, unknown>) {
    const base = this.config.baseUrl ?? 'https://graph.facebook.com/v21.0';
    try {
      const res = await fetch(`${base}/${encodeURIComponent(this.config.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.config.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });
      const raw = await res.text();
      if (!res.ok) return err(httpError('WhatsApp', res.status, raw));
      let id: string | undefined;
      try {
        id = (JSON.parse(raw) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id;
      } catch {
        id = undefined;
      }
      if (!id) return err({ kind: 'unavailable' as const, message: UNCLEAR, retryable: false });
      return ok({ externalId: id, messageId: null });
    } catch (e) {
      const code = causeCode(e);
      if (code && NOT_SENT.has(code)) {
        return err({
          kind: 'unavailable' as const,
          message: `WhatsApp unreachable (${code})`,
          retryable: true,
        });
      }
      return err({ kind: 'unavailable' as const, message: UNCLEAR, retryable: false });
    }
  }
}
