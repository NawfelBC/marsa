import { err, ok } from '@marsa/core/result';
import { messagesRepo, type TenantDb } from '@marsa/db';
import type { WhatsAppTemplate } from './types';
import type { SystemMailer } from '../mailer/types';
import type { EmailSender, OutboundDocument, OutboundEmail, WhatsAppOutbound } from './types';

// The demo adapters (04 §8, 09): they write the message into the tenant's own tables, where the /ops
// demo outbox and the phone simulator show it. Nothing leaves. In development an email may also be
// forwarded to Mailpit, which catches everything locally.

export class DemoEmailAdapter implements EmailSender {
  readonly adapter = 'email/demo';
  constructor(
    private readonly scope: TenantDb,
    private readonly connectionId: string,
    private readonly now: () => Date,
    private readonly forward: SystemMailer | null = null,
  ) {}

  /** Best effort: the outbox row is the send, so a Mailpit hiccup never makes the executor retry. */
  private async forwardCopy(email: OutboundEmail) {
    try {
      for (const r of email.to) {
        await this.forward!.send(
          { email: r.email, name: r.name },
          {
            subject: email.subject,
            text: email.body,
            html: `<pre style="font-family:inherit">${escapeHtml(email.body)}</pre>`,
          },
        );
      }
    } catch {
      // Local development only (Mailpit); the demo outbox already holds the message.
    }
  }

  async send(email: OutboundEmail, idempotencyKey: string) {
    const externalId = `demo:${idempotencyKey}`;
    try {
      const messageId = await messagesRepo.recordOutboundMessage(this.scope, {
        connectionId: this.connectionId,
        channel: 'email',
        externalId,
        // A reply quoting this Message-ID inherits the shipment, as with a real mailbox.
        internetMessageId: `<${externalId.replace(/[^A-Za-z0-9.:-]/g, '-')}@demo.marsa.local>`,
        fromAddress: email.fromAddress,
        to: email.to.map((r) => r.email),
        cc: email.cc.map((r) => r.email),
        subject: email.subject,
        bodyText: email.body,
        sentAt: this.now(),
        shipmentId: email.shipmentId ?? null,
        organizationId: email.organizationId ?? null,
      });
      if (this.forward) await this.forwardCopy(email);
      return ok({ externalId, messageId });
    } catch (e) {
      return err({
        kind: 'unavailable' as const,
        message: e instanceof Error ? e.message : 'demo outbox failed',
        retryable: true,
      });
    }
  }
}

export class WhatsAppSimulatorAdapter implements WhatsAppOutbound {
  readonly adapter = 'whatsapp/simulator';
  constructor(
    private readonly scope: TenantDb,
    private readonly connectionId: string,
    private readonly fromNumber: string | null,
    private readonly now: () => Date,
  ) {}

  /** The simulator shows what the owner reads: the template rendered with its variables. */
  async sendTemplate(to: string, _template: WhatsAppTemplate, rendered: string, idempotencyKey: string) {
    return this.sendText(to, rendered, idempotencyKey);
  }

  /** The simulator has no file viewer: the chat shows which document went with the caption. */
  async sendDocument(to: string, document: OutboundDocument, caption: string | null, idempotencyKey: string) {
    const line = `Attached: ${document.filename}`;
    return this.sendText(to, caption ? `${caption}\n${line}` : line, idempotencyKey);
  }

  async sendText(to: string, text: string, idempotencyKey: string) {
    const externalId = `sim:${idempotencyKey}`;
    try {
      const messageId = await messagesRepo.recordOutboundMessage(this.scope, {
        connectionId: this.connectionId,
        channel: 'whatsapp',
        externalId,
        fromAddress: this.fromNumber,
        to: [to],
        cc: [],
        subject: null,
        bodyText: text,
        sentAt: this.now(),
      });
      return ok({ externalId, messageId });
    } catch (e) {
      return err({
        kind: 'unavailable' as const,
        message: e instanceof Error ? e.message : 'simulator failed',
        retryable: true,
      });
    }
  }
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
