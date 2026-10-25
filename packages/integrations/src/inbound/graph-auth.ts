import { createHmac, timingSafeEqual } from 'node:crypto';

// Microsoft 365 for shared mailboxes (B50): a client's administrator grants Marsa's multi-tenant app the
// Mail.ReadWrite and Mail.Send application permissions once (admin consent); Marsa then gets app-only
// tokens for that directory with the client-credentials grant. No user's password or refresh token is
// stored, and shared mailboxes (quotes@, accounts@) work without a licence-holder signing in.

export interface GraphAppCredentials {
  clientId: string;
  clientSecret: string;
  /** Tests point this at MSW. */
  authorityBase?: string;
}

const AUTHORITY = 'https://login.microsoftonline.com';

export function adminConsentUrl(input: { clientId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  return `${AUTHORITY}/organizations/v2.0/adminconsent?${q}&scope=${encodeURIComponent('https://graph.microsoft.com/.default')}`;
}

export class GraphAuthError extends Error {
  constructor(
    message: string,
    /** The consent or the secret is no longer valid: a person must reconnect. */
    readonly permanent: boolean,
  ) {
    super(message);
  }
}

/** App-only tokens per client directory, cached until five minutes before they expire. */
export class GraphTokenProvider {
  private readonly cache = new Map<string, { token: string; expiresAt: number }>();
  constructor(
    private readonly creds: GraphAppCredentials,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async token(directoryId: string): Promise<string> {
    const cached = this.cache.get(directoryId);
    if (cached && cached.expiresAt - 5 * 60_000 > this.now().getTime()) return cached.token;
    const base = this.creds.authorityBase ?? AUTHORITY;
    let res: Response;
    try {
      res = await fetch(`${base}/${encodeURIComponent(directoryId)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.creds.clientId,
          client_secret: this.creds.clientSecret,
          scope: 'https://graph.microsoft.com/.default',
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new GraphAuthError(`Microsoft sign-in unreachable: ${e instanceof Error ? e.message : e}`, false);
    }
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !body.access_token) {
      // 400/401 invalid_client, unauthorized_client, consent revoked: retrying cannot fix them.
      const permanent = res.status === 400 || res.status === 401 || res.status === 403;
      throw new GraphAuthError(
        `Microsoft refused the app token (${res.status}${body.error ? ` ${body.error}` : ''})`,
        permanent,
      );
    }
    this.cache.set(directoryId, {
      token: body.access_token,
      expiresAt: this.now().getTime() + (body.expires_in ?? 3600) * 1000,
    });
    return body.access_token;
  }
}

/**
 * The secret Graph echoes in every notification (`clientState`): derived from the mailbox id, so a forged
 * notification for a mailbox is refused without storing a secret per mailbox.
 */
export function graphClientState(secret: string, mailboxId: string): string {
  return createHmac('sha256', secret)
    .update(`graph-subscription:${mailboxId}`)
    .digest('base64url')
    .slice(0, 64);
}

export function verifyGraphClientState(secret: string, mailboxId: string, received: unknown): boolean {
  if (typeof received !== 'string') return false;
  const expected = Buffer.from(graphClientState(secret, mailboxId));
  const got = Buffer.from(received);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
