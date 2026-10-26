import type { Result } from '@marsa/core/result';

// Outbound sending (04 §8): what the approval executor hands an adapter, and what it gets back. Only
// the executor holds these adapters (D4); apps cannot import them (B12).

export interface OutboundRecipient {
  email: string;
  name: string | null;
}

export interface OutboundEmail {
  fromAddress: string | null;
  to: OutboundRecipient[];
  cc: OutboundRecipient[];
  subject: string;
  body: string;
  /** The external id of the message this replies to (Graph reply keeps the thread). */
  replyToExternalId: string | null;
  attachments: Array<{ filename: string; contentType: string; bytes: Uint8Array }>;
  shipmentId?: string | null;
  organizationId?: string | null;
}

export interface IntegrationError {
  /** `cursor_expired`: a mail delta cursor the provider no longer knows; the sync starts over. */
  kind: 'not_configured' | 'rejected' | 'unavailable' | 'refused_demo' | 'cursor_expired';
  message: string;
  retryable: boolean;
}

export interface SendResult {
  externalId: string;
  /** The `messages` row written for it (demo adapters), for the outbox and timelines. */
  messageId: string | null;
}

export interface SendOptions {
  /**
   * An earlier attempt may have reached the provider (a timeout, a crash): look for the message among
   * what was already sent before sending again (02 §4.5).
   */
  checkSent?: boolean;
}

export interface EmailSender {
  readonly adapter: string;
  send(
    email: OutboundEmail,
    idempotencyKey: string,
    options?: SendOptions,
  ): Promise<Result<SendResult, IntegrationError>>;
}

/** A pre-approved Meta template (D25): fixed body, single-line variables filled in order. */
export interface WhatsAppTemplate {
  name: string;
  /** Meta language code ("en", "ar"). */
  language: string;
  params: string[];
}

export interface OutboundDocument {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface WhatsAppSender {
  readonly adapter: string;
  sendText(to: string, text: string, idempotencyKey: string): Promise<Result<SendResult, IntegrationError>>;
  /** Outside the 24-hour window only templates go out; `rendered` is what the person reads (simulator, records). */
  sendTemplate(
    to: string,
    template: WhatsAppTemplate,
    rendered: string,
    idempotencyKey: string,
  ): Promise<Result<SendResult, IntegrationError>>;
}

/** What the approval executor sends to customers with: internal notices never carry files. */
export interface WhatsAppOutbound extends WhatsAppSender {
  /** A file as a WhatsApp document, with an optional caption (at most 1,024 characters). */
  sendDocument(
    to: string,
    document: OutboundDocument,
    caption: string | null,
    idempotencyKey: string,
  ): Promise<Result<SendResult, IntegrationError>>;
}

export interface OutboundAdapters {
  email: EmailSender | null;
  whatsapp: WhatsAppOutbound | null;
  /** Why a channel is missing ("No mailbox is connected"). */
  missing: { email?: string; whatsapp?: string };
}

/** Maps an HTTP status from a provider to an integration error. */
export function httpError(provider: string, status: number, detail: string): IntegrationError {
  if (status === 401 || status === 403) {
    return {
      kind: 'not_configured',
      message: `${provider} refused the credentials (${status})`,
      retryable: false,
    };
  }
  if (status === 429 || status >= 500) {
    return { kind: 'unavailable', message: `${provider} is unavailable (${status})`, retryable: true };
  }
  return {
    kind: 'rejected',
    message: `${provider} rejected the message (${status}): ${detail.slice(0, 200)}`,
    retryable: false,
  };
}
