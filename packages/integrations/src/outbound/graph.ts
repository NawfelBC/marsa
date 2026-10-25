import { err, ok } from '@marsa/core/result';
import { httpError, type EmailSender, type OutboundEmail, type SendOptions } from './types';

// Microsoft Graph send and reply (04 §8, behind configuration): the tenant's own mailbox sends, so
// replies stay in the customer's thread. Graph's sendMail has no idempotency key, so every message
// carries ours twice (02 §4.5): as an `x-marsa-approval-id` internet header for people reading the
// source, and as a named extended property, which Graph can filter on. Before a retry the executor asks
// for the Sent Items lookup; a message found there is not sent again.

export interface GraphConfig {
  /** The mailbox that sends when the draft names none (UPN or id). */
  mailbox: string;
  getAccessToken: () => Promise<string>;
  /** The trace id, sent as client-request-id so Microsoft support can find the call. */
  traceId: string;
  baseUrl?: string;
}

/** A named MAPI string property in Marsa's own property set (any fixed GUID works). */
export const MARSA_KEY_PROPERTY = 'String {6d3c8a52-4f1e-4b7a-9c2d-5e8f0a1b3c4d} Name MarsaIdempotencyKey';

export class GraphEmailAdapter implements EmailSender {
  readonly adapter = 'email/graph';
  constructor(private readonly config: GraphConfig) {}

  private message(email: OutboundEmail, idempotencyKey: string) {
    const recipients = (list: OutboundEmail['to']) =>
      list.map((r) => ({ emailAddress: { address: r.email, ...(r.name ? { name: r.name } : {}) } }));
    return {
      subject: email.subject,
      body: { contentType: 'Text', content: email.body },
      toRecipients: recipients(email.to),
      ccRecipients: recipients(email.cc),
      internetMessageHeaders: [{ name: 'x-marsa-approval-id', value: idempotencyKey }],
      singleValueExtendedProperties: [{ id: MARSA_KEY_PROPERTY, value: idempotencyKey }],
      attachments: email.attachments.map((a) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: a.filename,
        contentType: a.contentType,
        contentBytes: Buffer.from(a.bytes).toString('base64'),
      })),
    };
  }

  /** The id of a Sent Items message carrying this key, if any. */
  private async findSent(base: string, user: string, token: string, idempotencyKey: string) {
    const filter = `singleValueExtendedProperties/Any(ep: ep/id eq '${MARSA_KEY_PROPERTY}' and ep/value eq '${idempotencyKey.replace(/'/g, "''")}')`;
    const res = await fetch(
      `${base}/users/${user}/mailFolders/SentItems/messages?$filter=${encodeURIComponent(filter)}&$select=id&$top=1`,
      {
        headers: { authorization: `Bearer ${token}`, 'client-request-id': this.config.traceId },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) throw new Error(`Sent Items lookup failed (${res.status})`);
    const body = (await res.json()) as { value?: Array<{ id?: string }> };
    return body.value?.[0]?.id ?? null;
  }

  async send(email: OutboundEmail, idempotencyKey: string, options: SendOptions = {}) {
    const base = this.config.baseUrl ?? 'https://graph.microsoft.com/v1.0';
    const user = encodeURIComponent(email.fromAddress ?? this.config.mailbox);
    let token: string;
    try {
      token = await this.config.getAccessToken();
    } catch (e) {
      return err({
        kind: 'not_configured' as const,
        message: e instanceof Error ? e.message : 'no Graph token',
        retryable: false,
      });
    }
    if (options.checkSent) {
      try {
        const found = await this.findSent(base, user, token, idempotencyKey);
        if (found) return ok({ externalId: found, messageId: null });
      } catch (e) {
        // Without the lookup a resend could duplicate: try again later rather than risk it.
        return err({
          kind: 'unavailable' as const,
          message: e instanceof Error ? e.message : 'Sent Items lookup failed',
          retryable: true,
        });
      }
    }
    const url = email.replyToExternalId
      ? `${base}/users/${user}/messages/${encodeURIComponent(email.replyToExternalId)}/reply`
      : `${base}/users/${user}/sendMail`;
    const message = this.message(email, idempotencyKey);
    const body = email.replyToExternalId ? { message, comment: '' } : { message, saveToSentItems: true };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'client-request-id': this.config.traceId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status !== 202 && !res.ok)
        return err(httpError('Microsoft Graph', res.status, await res.text()));
      return ok({ externalId: `graph:${idempotencyKey}`, messageId: null });
    } catch (e) {
      // The request may have reached Graph: the retry looks in Sent Items first (checkSent).
      return err({
        kind: 'unavailable' as const,
        message: e instanceof Error ? e.message : 'Graph unreachable',
        retryable: true,
      });
    }
  }
}
