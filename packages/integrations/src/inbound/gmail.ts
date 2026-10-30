import { err, ok, type Result } from '@marsa/core/result';
import { httpError, type IntegrationError } from '../outbound/types';
import { parseMime } from './mime';
import type { InboundEmail, MailboxPage, MailboxReader } from './types';

// Gmail inbox sync behind configuration (11 M5): the History API lists messages added to the inbox
// since the stored history id; each is read raw and parsed like any RFC 5322 message. The first run
// stores the current history id and reads nothing older (no backfill of the whole mailbox).

export interface GmailReaderConfig {
  getAccessToken: () => Promise<string>;
  baseUrl?: string;
  /** History pages read per run (100 entries each). */
  maxPages?: number;
}

export interface GoogleOAuthCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenUrl?: string;
}

/** An access token from the stored refresh token (Google rotates neither on refresh). */
export async function googleAccessToken(creds: GoogleOAuthCredentials): Promise<string> {
  const res = await fetch(creds.tokenUrl ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw Object.assign(new Error(`Google refused the refresh token (${res.status} ${body.error ?? ''})`), {
      permanent: res.status === 400 || res.status === 401,
    });
  }
  return body.access_token;
}

export class GmailMailboxReader implements MailboxReader {
  readonly adapter = 'email/gmail';
  constructor(private readonly config: GmailReaderConfig) {}

  private get base() {
    return this.config.baseUrl ?? 'https://gmail.googleapis.com/gmail/v1/users/me';
  }

  private async get(path: string): Promise<Result<Response, IntegrationError>> {
    let token: string;
    try {
      token = await this.config.getAccessToken();
    } catch (e) {
      const permanent = (e as { permanent?: boolean }).permanent !== false;
      return err({
        kind: permanent ? 'not_configured' : 'unavailable',
        message: e instanceof Error ? e.message : 'no Google token',
        retryable: !permanent,
      });
    }
    try {
      return ok(
        await fetch(`${this.base}${path}`, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(30_000),
        }),
      );
    } catch (e) {
      return err({
        kind: 'unavailable',
        message: `Gmail unreachable: ${e instanceof Error ? e.message : String(e)}`,
        retryable: true,
      });
    }
  }

  async listNewMessages(cursor: string | null): Promise<Result<MailboxPage, IntegrationError>> {
    if (!cursor) {
      const r = await this.get('/profile');
      if (!r.ok) return r;
      if (!r.value.ok) return err(httpError('Gmail', r.value.status, await r.value.text()));
      const profile = (await r.value.json()) as { historyId: string };
      return ok({ messages: [], nextCursor: profile.historyId, more: false });
    }
    // The cursor is a history id, or "historyId|pageToken" while a long history is read page by page.
    const [startHistoryId, startPage] = cursor.split('|') as [string, string | undefined];
    const ids: Array<{ id: string; threadId: string | null }> = [];
    let pageToken: string | undefined = startPage;
    let historyId = startHistoryId;
    const maxPages = this.config.maxPages ?? 10;
    for (let page = 0; page < maxPages; page++) {
      const q = new URLSearchParams({
        startHistoryId,
        historyTypes: 'messageAdded',
        labelId: 'INBOX',
        maxResults: '100',
      });
      if (pageToken) q.set('pageToken', pageToken);
      const r = await this.get(`/history?${q}`);
      if (!r.ok) return r;
      if (r.value.status === 404) {
        return err({ kind: 'cursor_expired', message: 'The Gmail history id expired', retryable: true });
      }
      if (!r.value.ok) return err(httpError('Gmail', r.value.status, await r.value.text()));
      const body = (await r.value.json()) as {
        history?: Array<{ messagesAdded?: Array<{ message: { id: string; threadId?: string } }> }>;
        nextPageToken?: string;
        historyId?: string;
      };
      for (const h of body.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          if (!ids.some((x) => x.id === added.message.id)) {
            ids.push({ id: added.message.id, threadId: added.message.threadId ?? null });
          }
        }
      }
      if (body.historyId) historyId = body.historyId;
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    const read = await this.readRaw(ids);
    if (!read.ok) return read;
    const messages = read.value;
    // Pages left over (a very busy mailbox): the next run continues from the next page, never from the start.
    return ok({
      messages,
      nextCursor: pageToken ? `${startHistoryId}|${pageToken}` : historyId,
      more: Boolean(pageToken),
    });
  }

  /** Each message read raw and parsed like any RFC 5322 message; one deleted meanwhile is skipped. */
  private async readRaw(
    ids: Array<{ id: string; threadId: string | null }>,
  ): Promise<Result<InboundEmail[], IntegrationError>> {
    const messages: InboundEmail[] = [];
    for (const { id, threadId } of ids) {
      const r = await this.get(`/messages/${encodeURIComponent(id)}?format=raw`);
      if (!r.ok) return r;
      if (r.value.status === 404) continue;
      if (!r.value.ok) return err(httpError('Gmail', r.value.status, await r.value.text()));
      const body = (await r.value.json()) as { raw: string; threadId?: string; internalDate?: string };
      const parsed = await parseMime(Buffer.from(body.raw, 'base64url'), {
        externalId: id,
        threadExternalId: body.threadId ?? threadId,
      });
      if (body.internalDate && parsed.receivedAt.getTime() === 0) {
        parsed.receivedAt = new Date(Number(body.internalDate));
      }
      messages.push(parsed);
    }
    return ok(messages);
  }

  /** Past mail by query (M14): `after:`/`before:` in seconds, the INBOX or SENT label, 50 a page. */
  async listHistory(
    folder: 'inbox' | 'sent',
    cursor: string | null,
    options: { since: Date; before?: Date },
  ): Promise<Result<MailboxPage, IntegrationError>> {
    const q = [
      `after:${Math.floor(options.since.getTime() / 1000)}`,
      ...(options.before ? [`before:${Math.floor(options.before.getTime() / 1000)}`] : []),
    ].join(' ');
    const params = new URLSearchParams({
      q,
      labelIds: folder === 'sent' ? 'SENT' : 'INBOX',
      maxResults: '50',
    });
    if (cursor) params.set('pageToken', cursor);
    const r = await this.get(`/messages?${params}`);
    if (!r.ok) return r;
    if (!r.value.ok) return err(httpError('Gmail', r.value.status, await r.value.text()));
    const body = (await r.value.json()) as {
      messages?: Array<{ id: string; threadId?: string }>;
      nextPageToken?: string;
    };
    const read = await this.readRaw(
      (body.messages ?? []).map((m) => ({ id: m.id, threadId: m.threadId ?? null })),
    );
    if (!read.ok) return read;
    return ok({
      messages: read.value,
      nextCursor: body.nextPageToken ?? '',
      more: Boolean(body.nextPageToken),
    });
  }

  async getAttachment(): Promise<Result<Uint8Array, IntegrationError>> {
    // Raw messages carry their attachments inline.
    return err({
      kind: 'rejected',
      message: 'Gmail attachments come with the raw message',
      retryable: false,
    });
  }
}
