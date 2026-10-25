import type { Env } from '@marsa/core/env';
import { err, ok, type Result } from '@marsa/core/result';
import type { IntegrationError } from '../outbound/types';
import { decryptCredentials } from '../secrets';
import { GmailMailboxReader, googleAccessToken } from './gmail';
import { GraphMailboxReader } from './graph';
import { GraphTokenProvider } from './graph-auth';
import type { MailboxReader } from './types';

// The reader for one mailbox (mail.sync). Microsoft 365 uses app-only tokens for the client's directory
// (B50); Gmail uses the refresh token stored encrypted on the connection. A connection that cannot be
// used fails with a reason people can act on ("Reconnect Microsoft 365").

export type InboundEnv = Pick<
  Env,
  'MS_CLIENT_ID' | 'MS_CLIENT_SECRET' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'ENCRYPTION_KEY'
>;

export function graphTokenProvider(env: InboundEnv, now?: () => Date): GraphTokenProvider | null {
  if (!env.MS_CLIENT_ID || !env.MS_CLIENT_SECRET) return null;
  return new GraphTokenProvider({ clientId: env.MS_CLIENT_ID, clientSecret: env.MS_CLIENT_SECRET }, now);
}

const notConfigured = (message: string): IntegrationError => ({
  kind: 'not_configured',
  message,
  retryable: false,
});

export function createMailboxReader(input: {
  connection: { kind: string; config: Record<string, unknown>; credentialsEncrypted: Uint8Array | null };
  mailbox: { address: string };
  env: InboundEnv;
  traceId: string;
  graphTokens?: GraphTokenProvider | null;
}): Result<MailboxReader, IntegrationError> {
  const { connection, env } = input;
  if (connection.kind === 'outlook') {
    const tokens = input.graphTokens ?? graphTokenProvider(env);
    const directoryId =
      typeof connection.config.directoryId === 'string' ? connection.config.directoryId : null;
    if (!tokens) return err(notConfigured('Microsoft 365 is not set up on this server (MS_CLIENT_ID)'));
    if (!directoryId) return err(notConfigured('Reconnect Microsoft 365: the consent is missing'));
    return ok(
      new GraphMailboxReader({
        mailbox: input.mailbox.address,
        getAccessToken: () => tokens.token(directoryId),
        traceId: input.traceId,
      }),
    );
  }
  if (connection.kind === 'gmail') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return err(notConfigured('Gmail is not set up on this server (GOOGLE_CLIENT_ID)'));
    }
    let creds: Record<string, unknown> | null = null;
    try {
      creds =
        connection.credentialsEncrypted && env.ENCRYPTION_KEY
          ? decryptCredentials(env.ENCRYPTION_KEY, connection.credentialsEncrypted)
          : null;
    } catch {
      creds = null;
    }
    const refreshToken = typeof creds?.refreshToken === 'string' ? creds.refreshToken : null;
    if (!refreshToken) return err(notConfigured('Reconnect Gmail: its stored sign-in could not be used'));
    const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
    return ok(
      new GmailMailboxReader({
        getAccessToken: () => googleAccessToken({ clientId, clientSecret, refreshToken }),
      }),
    );
  }
  return err(notConfigured(`${connection.kind} mailboxes are not synced`));
}
