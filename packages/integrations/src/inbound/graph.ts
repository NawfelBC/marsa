import { err, ok, type Result } from '@marsa/core/result';
import { httpError, type IntegrationError } from '../outbound/types';
import {
  keptHeaders,
  type InboundAttachment,
  type InboundEmail,
  type MailboxPage,
  type MailboxReader,
} from './types';

// Microsoft Graph inbox sync (04 §8, 02 §3.1 step 1): the delta query lists what is new since the
// stored delta link; each new message is then read with its headers and attachment list. Webhook
// notifications only say "something changed": the same delta read runs, so a notification delivered
// twice stores nothing twice.

export interface GraphReaderConfig {
  mailbox: string;
  getAccessToken: () => Promise<string>;
  traceId: string;
  baseUrl?: string;
  /** Delta pages read per run (50 messages each); the rest waits for the next run. */
  maxPages?: number;
}

type GraphMessage = {
  id: string;
  internetMessageId?: string | null;
  conversationId?: string | null;
  subject?: string | null;
  receivedDateTime?: string;
  from?: { emailAddress?: { address?: string; name?: string } } | null;
  toRecipients?: Array<{ emailAddress?: { address?: string } }>;
  ccRecipients?: Array<{ emailAddress?: { address?: string } }>;
  body?: { contentType?: string; content?: string };
  internetMessageHeaders?: Array<{ name: string; value: string }>;
  attachments?: Array<{
    '@odata.type'?: string;
    id: string;
    name?: string;
    contentType?: string | null;
    size?: number;
    isInline?: boolean;
  }>;
};

const SELECT = [
  'id',
  'internetMessageId',
  'conversationId',
  'subject',
  'receivedDateTime',
  'from',
  'toRecipients',
  'ccRecipients',
  'body',
  'internetMessageHeaders',
].join(',');

const unreachable = (e: unknown): IntegrationError => ({
  kind: 'unavailable',
  message: `Microsoft Graph unreachable: ${e instanceof Error ? e.message : String(e)}`,
  retryable: true,
});

export class GraphMailboxReader implements MailboxReader {
  readonly adapter = 'email/graph';
  constructor(private readonly config: GraphReaderConfig) {}

  private get base() {
    return this.config.baseUrl ?? 'https://graph.microsoft.com/v1.0';
  }
  private get user() {
    return encodeURIComponent(this.config.mailbox);
  }

  private async get(url: string, accept = 'application/json'): Promise<Result<Response, IntegrationError>> {
    let token: string;
    try {
      token = await this.config.getAccessToken();
    } catch (e) {
      const permanent = (e as { permanent?: boolean }).permanent !== false;
      return err({
        kind: permanent ? 'not_configured' : 'unavailable',
        message: e instanceof Error ? e.message : 'no Graph token',
        retryable: !permanent,
      });
    }
    try {
      const res = await fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          accept,
          prefer: 'odata.maxpagesize=50, outlook.body-content-type="html"',
          'client-request-id': this.config.traceId,
        },
        signal: AbortSignal.timeout(30_000),
      });
      return ok(res);
    } catch (e) {
      return err(unreachable(e));
    }
  }

  async listNewMessages(
    cursor: string | null,
    options: { since?: Date } = {},
  ): Promise<Result<MailboxPage, IntegrationError>> {
    // A first sync reads a window, never years of mail (B52); the delta link then carries on from there.
    const window = options.since
      ? `&$filter=${encodeURIComponent(`receivedDateTime ge ${options.since.toISOString()}`)}`
      : '';
    let url =
      cursor ?? `${this.base}/users/${this.user}/mailFolders/inbox/messages/delta?$select=id${window}`;
    const ids: string[] = [];
    const maxPages = this.config.maxPages ?? 5;
    for (let page = 0; page < maxPages; page++) {
      const r = await this.get(url);
      if (!r.ok) return r;
      const res = r.value;
      if (!res.ok) {
        const text = await res.text();
        // An expired delta token: start over (stored messages are not duplicated).
        if (res.status === 410 || /syncStateNotFound|resyncRequired|SyncStateInvalid/i.test(text)) {
          return err({ kind: 'cursor_expired', message: 'The mailbox delta token expired', retryable: true });
        }
        return err(httpError('Microsoft Graph', res.status, text));
      }
      const body = (await res.json()) as {
        value?: Array<{ id: string; '@removed'?: unknown }>;
        '@odata.nextLink'?: string;
        '@odata.deltaLink'?: string;
      };
      for (const item of body.value ?? []) if (!item['@removed']) ids.push(item.id);
      if (body['@odata.deltaLink']) {
        return this.read(ids, body['@odata.deltaLink'], false);
      }
      if (!body['@odata.nextLink']) return this.read(ids, url, false);
      url = body['@odata.nextLink'];
    }
    return this.read(ids, url, true);
  }

  async listHistory(
    folder: 'inbox' | 'sent',
    cursor: string | null,
    options: { since: Date; before?: Date },
  ): Promise<Result<MailboxPage, IntegrationError>> {
    // Sent Items is the well-known folder `sentitems`; Mail.ReadWrite (B50) reads it like the Inbox.
    const range = [
      `receivedDateTime ge ${options.since.toISOString()}`,
      ...(options.before ? [`receivedDateTime lt ${options.before.toISOString()}`] : []),
    ].join(' and ');
    let url =
      cursor ??
      `${this.base}/users/${this.user}/mailFolders/${folder === 'sent' ? 'sentitems' : 'inbox'}/messages?$select=id&$top=50&$orderby=${encodeURIComponent('receivedDateTime desc')}&$filter=${encodeURIComponent(range)}`;
    const ids: string[] = [];
    const maxPages = this.config.maxPages ?? 2;
    for (let page = 0; page < maxPages; page++) {
      const r = await this.get(url);
      if (!r.ok) return r;
      if (!r.value.ok) return err(httpError('Microsoft Graph', r.value.status, await r.value.text()));
      const body = (await r.value.json()) as { value?: Array<{ id: string }>; '@odata.nextLink'?: string };
      for (const item of body.value ?? []) ids.push(item.id);
      const next = body['@odata.nextLink'];
      if (!next) return this.read(ids, '', false);
      url = next;
    }
    return this.read(ids, url, true);
  }

  private async read(
    ids: string[],
    nextCursor: string,
    more: boolean,
  ): Promise<Result<MailboxPage, IntegrationError>> {
    const messages: InboundEmail[] = [];
    for (const id of [...new Set(ids)]) {
      const r = await this.get(
        `${this.base}/users/${this.user}/messages/${encodeURIComponent(id)}?$select=${SELECT}&$expand=attachments($select=id,name,contentType,size,isInline)`,
      );
      if (!r.ok) return r;
      if (r.value.status === 404) continue; // deleted in Outlook before we read it (edge case 15)
      if (!r.value.ok) {
        const error = httpError('Microsoft Graph', r.value.status, await r.value.text());
        // A message Graph refuses to read (an odd item type) must not block the mailbox; outages retry.
        if (error.retryable || error.kind === 'not_configured') return err(error);
        continue;
      }
      const raw = await r.value.text();
      messages.push(toInbound(JSON.parse(raw) as GraphMessage, raw));
    }
    return ok({ messages, nextCursor, more });
  }

  async getAttachment(
    messageExternalId: string,
    attachmentId: string,
  ): Promise<Result<Uint8Array, IntegrationError>> {
    const r = await this.get(
      `${this.base}/users/${this.user}/messages/${encodeURIComponent(messageExternalId)}/attachments/${encodeURIComponent(attachmentId)}/$value`,
      '*/*',
    );
    if (!r.ok) return r;
    if (!r.value.ok) return err(httpError('Microsoft Graph', r.value.status, await r.value.text()));
    return ok(new Uint8Array(await r.value.arrayBuffer()));
  }
}

function toInbound(m: GraphMessage, raw: string): InboundEmail {
  const attachments: InboundAttachment[] = (m.attachments ?? []).flatMap((a) => {
    const type = a['@odata.type'] ?? '#microsoft.graph.fileAttachment';
    if (type.endsWith('referenceAttachment')) return []; // a link to OneDrive, not a file
    const item = type.endsWith('itemAttachment'); // an attached email: its MIME comes back from $value
    return [
      {
        id: a.id,
        filename: item ? `${a.name ?? 'attached-email'}.eml` : (a.name ?? 'attachment'),
        contentType: item ? 'message/rfc822' : a.contentType || 'application/octet-stream',
        sizeBytes: a.size ?? 0,
        isInline: a.isInline ?? false,
        contentId: null,
        bytes: null,
      },
    ];
  });
  const html = m.body?.contentType?.toLowerCase() === 'html' ? (m.body.content ?? null) : null;
  const text = m.body?.contentType?.toLowerCase() === 'text' ? (m.body.content ?? null) : null;
  return {
    externalId: m.id,
    internetMessageId: m.internetMessageId ?? null,
    threadExternalId: m.conversationId ?? null,
    from: {
      address: m.from?.emailAddress?.address?.toLowerCase() ?? null,
      name: m.from?.emailAddress?.name ?? null,
    },
    to: (m.toRecipients ?? [])
      .map((r) => r.emailAddress?.address?.toLowerCase())
      .filter((x): x is string => !!x),
    cc: (m.ccRecipients ?? [])
      .map((r) => r.emailAddress?.address?.toLowerCase())
      .filter((x): x is string => !!x),
    subject: m.subject ?? null,
    bodyText: text,
    bodyHtml: html,
    receivedAt: m.receivedDateTime ? new Date(m.receivedDateTime) : new Date(0),
    headers: keptHeaders(m.internetMessageHeaders ?? []),
    attachments,
    raw: { contentType: 'application/json', extension: 'json', bytes: new TextEncoder().encode(raw) },
  };
}

// ---------- Change notifications (webhook subscriptions) ----------

export interface SubscriptionConfig {
  getAccessToken: () => Promise<string>;
  traceId: string;
  baseUrl?: string;
}

/** Graph allows at most 7 days for mail subscriptions; 3 days leaves room for missed renewals. */
export const SUBSCRIPTION_LIFETIME_MS = 3 * 24 * 3_600_000;

async function graphCall(
  config: SubscriptionConfig,
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<Result<Response, IntegrationError>> {
  let token: string;
  try {
    token = await config.getAccessToken();
  } catch (e) {
    return err({
      kind: 'not_configured',
      message: e instanceof Error ? e.message : 'no token',
      retryable: false,
    });
  }
  try {
    return ok(
      await fetch(`${config.baseUrl ?? 'https://graph.microsoft.com/v1.0'}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'client-request-id': config.traceId,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      }),
    );
  } catch (e) {
    return err(unreachable(e));
  }
}

export async function createSubscription(
  config: SubscriptionConfig,
  input: { mailbox: string; notificationUrl: string; clientState: string; expiresAt: Date },
): Promise<Result<{ id: string; expiresAt: Date }, IntegrationError>> {
  const r = await graphCall(config, 'POST', '/subscriptions', {
    changeType: 'created',
    notificationUrl: input.notificationUrl,
    resource: `users/${input.mailbox}/mailFolders('inbox')/messages`,
    expirationDateTime: input.expiresAt.toISOString(),
    clientState: input.clientState,
  });
  if (!r.ok) return r;
  if (!r.value.ok) return err(httpError('Microsoft Graph', r.value.status, await r.value.text()));
  const body = (await r.value.json()) as { id: string; expirationDateTime: string };
  return ok({ id: body.id, expiresAt: new Date(body.expirationDateTime) });
}

/** Extends a subscription; `gone` means Graph no longer has it and it must be created again. */
export async function renewSubscription(
  config: SubscriptionConfig,
  subscriptionId: string,
  expiresAt: Date,
): Promise<Result<{ expiresAt: Date } | { gone: true }, IntegrationError>> {
  const r = await graphCall(config, 'PATCH', `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    expirationDateTime: expiresAt.toISOString(),
  });
  if (!r.ok) return r;
  if (r.value.status === 404) return ok({ gone: true });
  if (!r.value.ok) return err(httpError('Microsoft Graph', r.value.status, await r.value.text()));
  const body = (await r.value.json()) as { expirationDateTime: string };
  return ok({ expiresAt: new Date(body.expirationDateTime) });
}
