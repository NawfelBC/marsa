import { err, ok } from '@marsa/core/result';
import { httpError, type EmailSender, type OutboundEmail } from './types';

// Microsoft Graph send and reply (04 §8, behind configuration): the tenant's own mailbox sends, so
// replies stay in the customer's thread. Graph's sendMail has no idempotency key: the executor's
// outbound_messages record guarantees a message is sent once.

export interface GraphConfig {
  /** The mailbox that sends (UPN or id). */
  mailbox: string;
  getAccessToken: () => Promise<string>;
  /** The trace id, sent as client-request-id so Microsoft support can find the call. */
  traceId: string;
  baseUrl?: string;
}

export class GraphEmailAdapter implements EmailSender {
  readonly adapter = 'email/graph';
  constructor(private readonly config: GraphConfig) {}

  private message(email: OutboundEmail) {
    const recipients = (list: OutboundEmail['to']) =>
      list.map((r) => ({ emailAddress: { address: r.email, ...(r.name ? { name: r.name } : {}) } }));
    return {
      subject: email.subject,
      body: { contentType: 'Text', content: email.body },
      toRecipients: recipients(email.to),
      ccRecipients: recipients(email.cc),
      attachments: email.attachments.map((a) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: a.filename,
        contentType: a.contentType,
        contentBytes: Buffer.from(a.bytes).toString('base64'),
      })),
    };
  }

  async send(email: OutboundEmail, idempotencyKey: string) {
    const base = this.config.baseUrl ?? 'https://graph.microsoft.com/v1.0';
    const user = encodeURIComponent(this.config.mailbox);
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
    const url = email.replyToExternalId
      ? `${base}/users/${user}/messages/${encodeURIComponent(email.replyToExternalId)}/reply`
      : `${base}/users/${user}/sendMail`;
    const body = email.replyToExternalId
      ? { message: this.message(email), comment: '' }
      : { message: this.message(email), saveToSentItems: true };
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
      return err({
        kind: 'unavailable' as const,
        message: e instanceof Error ? e.message : 'Graph unreachable',
        retryable: true,
      });
    }
  }
}
