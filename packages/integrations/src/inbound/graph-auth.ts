import { createHmac, timingSafeEqual } from 'node:crypto';

// Microsoft 365 for shared mailboxes (B50): a client's administrator grants Marsa's multi-tenant app the
// Mail.ReadWrite, Mail.Send and Organization.Read.All (for verifiedDomains) application permissions once
// (admin consent); Marsa then gets app-only
// tokens for that directory with the client-credentials grant. No user's password or refresh token is
// stored, and shared mailboxes (quotes@, accounts@) work without a licence-holder signing in.

export interface GraphAppCredentials {
  clientId: string;
  clientSecret: string;
  /** Tests point this at MSW. */
  authorityBase?: string;
}

const AUTHORITY = 'https://login.microsoftonline.com';

/** Step 2 of connecting (B52): the administrator grants the app permissions for their own directory. */
export function adminConsentUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  directoryId: string;
}): string {
  const q = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    scope: 'https://graph.microsoft.com/.default',
  });
  return `${AUTHORITY}/${encodeURIComponent(input.directoryId)}/v2.0/adminconsent?${q}`;
}

/** Step 1 of connecting (B52): a Microsoft sign-in, which proves which directory the person belongs to. */
export function signInUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
}): string {
  const q = new URLSearchParams({
    client_id: input.clientId,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: input.redirectUri,
    scope: 'openid profile email',
    state: input.state,
    nonce: input.nonce,
    prompt: 'select_account',
  });
  return `${AUTHORITY}/organizations/oauth2/v2.0/authorize?${q}`;
}

export interface VerifiedSignIn {
  directoryId: string;
  name: string | null;
  username: string | null;
}

/**
 * Redeems the sign-in code at Microsoft's token endpoint and reads the id token. The token comes straight
 * from Microsoft over TLS in exchange for our client secret, so its issuer is proven by the connection
 * itself (OpenID Connect Core 3.1.3.7, item 6); the audience, nonce, expiry and issuer are still checked.
 * The directory id (`tid`) is the one the person really signed in to: never taken from a URL.
 */
export async function redeemSignIn(
  creds: GraphAppCredentials,
  input: { code: string; redirectUri: string; nonce: string; now: Date },
): Promise<VerifiedSignIn> {
  const base = creds.authorityBase ?? AUTHORITY;
  const res = await fetch(`${base}/organizations/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      scope: 'openid profile email',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!res.ok || !body.id_token)
    throw new GraphAuthError(`Microsoft sign-in failed (${res.status} ${body.error ?? ''})`, true);
  const part = body.id_token.split('.')[1];
  if (!part) throw new GraphAuthError('Microsoft returned a malformed id token', true);
  const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  const tid = typeof claims.tid === 'string' ? claims.tid : '';
  const valid =
    claims.aud === creds.clientId &&
    claims.nonce === input.nonce &&
    typeof claims.exp === 'number' &&
    claims.exp * 1000 > input.now.getTime() &&
    /^[0-9a-f-]{36}$/i.test(tid) &&
    claims.iss === `https://login.microsoftonline.com/${tid}/v2.0`;
  if (!valid)
    throw new GraphAuthError('Microsoft returned an id token that does not match this sign-in', true);
  return {
    directoryId: tid.toLowerCase(),
    name: typeof claims.name === 'string' ? claims.name : null,
    username: typeof claims.preferred_username === 'string' ? claims.preferred_username : null,
  };
}

/** The directory's verified domains (Graph `/organization`), which bound the mailboxes Marsa may read. */
export async function verifiedDomains(
  token: string,
  baseUrl = 'https://graph.microsoft.com/v1.0',
): Promise<string[]> {
  const res = await fetch(`${baseUrl}/organization?$select=verifiedDomains`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok)
    throw new GraphAuthError(`Microsoft Graph refused /organization (${res.status})`, res.status === 403);
  const body = (await res.json()) as { value?: Array<{ verifiedDomains?: Array<{ name?: string }> }> };
  return (body.value ?? []).flatMap((o) =>
    (o.verifiedDomains ?? []).map((d) => d.name?.toLowerCase()).filter((d): d is string => !!d),
  );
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
