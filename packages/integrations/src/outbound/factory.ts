import type { Env } from '@marsa/core/env';
import { messagesRepo, type TenantDb } from '@marsa/db';
import { SmtpMailer } from '../mailer/smtp';
import { decryptCredentials } from '../secrets';
import { DemoEmailAdapter, WhatsAppSimulatorAdapter } from './demo';
import { GraphEmailAdapter } from './graph';
import type { OutboundAdapters } from './types';
import { WhatsAppCloudAdapter } from './whatsapp-cloud';

// The outbound adapters of one tenant, for the approval executor only (D4; an architecture test keeps
// every other caller out). A demo tenant only ever gets the demo adapters (09: enforced and tested), so
// nothing it approves can reach a real customer. A real tenant only ever gets real adapters: a broken
// Outlook connection fails with "reconnect" instead of quietly "sending" into a demo outbox.

export type OutboundEnv = Pick<
  Env,
  | 'APP_ENV'
  | 'ENCRYPTION_KEY'
  | 'EMAIL_DEMO_FORWARD'
  | 'SMTP_HOST'
  | 'SMTP_PORT'
  | 'SMTP_USER'
  | 'SMTP_PASSWORD'
  | 'MAIL_FROM'
>;

const LOCAL_SMTP = /^(localhost|127\.0\.0\.1|mailpit|::1)$/;

/** Mailpit forwarding for demo emails: development only, and only to a local catcher. */
function mailpit(env: OutboundEnv): SmtpMailer | null {
  if (
    !env.EMAIL_DEMO_FORWARD ||
    env.APP_ENV === 'production' ||
    !env.SMTP_HOST ||
    !LOCAL_SMTP.test(env.SMTP_HOST)
  ) {
    return null;
  }
  return new SmtpMailer({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    from: env.MAIL_FROM ?? 'demo@marsa.local',
  });
}

function credentials(env: OutboundEnv, blob: Uint8Array | null): Record<string, unknown> | null {
  if (!blob || !env.ENCRYPTION_KEY) return null;
  try {
    return decryptCredentials(env.ENCRYPTION_KEY, blob);
  } catch {
    return null;
  }
}

export async function createOutboundAdapters(deps: {
  scope: TenantDb;
  isDemo: boolean;
  env: OutboundEnv;
  now: () => Date;
}): Promise<OutboundAdapters> {
  const { scope, env } = deps;
  const all = await messagesRepo.connectionsOf(scope, [
    'demo_email',
    'whatsapp_simulator',
    'outlook',
    'whatsapp',
  ]);
  const connected = all.filter((c) => c.status === 'connected');
  const demoEmail = connected.find((c) => c.kind === 'demo_email');
  const simulator = connected.find((c) => c.kind === 'whatsapp_simulator');
  const adapters: OutboundAdapters = { email: null, whatsapp: null, missing: {} };

  if (deps.isDemo) {
    adapters.email = demoEmail ? new DemoEmailAdapter(scope, demoEmail.id, deps.now, mailpit(env)) : null;
    const from = typeof simulator?.config.phoneNumber === 'string' ? simulator.config.phoneNumber : null;
    adapters.whatsapp = simulator ? new WhatsAppSimulatorAdapter(scope, simulator.id, from, deps.now) : null;
    if (!adapters.email) adapters.missing.email = 'The demo mailbox is not connected';
    if (!adapters.whatsapp) adapters.missing.whatsapp = 'The WhatsApp simulator is not connected';
    return adapters;
  }

  const outlook = connected.find((c) => c.kind === 'outlook');
  const outlookCreds = outlook ? credentials(env, outlook.credentialsEncrypted) : null;
  if (outlook && typeof outlookCreds?.accessToken === 'string') {
    const token = outlookCreds.accessToken;
    const mailbox = typeof outlook.config.mailbox === 'string' ? outlook.config.mailbox : null;
    if (mailbox) {
      adapters.email = new GraphEmailAdapter({
        mailbox,
        getAccessToken: async () => token,
        traceId: scope.ctx.traceId,
      });
    }
  }
  if (!adapters.email) {
    adapters.missing.email = outlook
      ? 'Reconnect Outlook (Settings → Connections): its stored sign-in could not be used'
      : 'No mailbox is connected (Settings → Connections)';
  }

  const whatsapp = connected.find((c) => c.kind === 'whatsapp');
  const waCreds = whatsapp ? credentials(env, whatsapp.credentialsEncrypted) : null;
  if (
    whatsapp &&
    typeof waCreds?.accessToken === 'string' &&
    typeof whatsapp.config.phoneNumberId === 'string'
  ) {
    adapters.whatsapp = new WhatsAppCloudAdapter({
      phoneNumberId: whatsapp.config.phoneNumberId,
      accessToken: waCreds.accessToken,
    });
  }
  if (!adapters.whatsapp) {
    adapters.missing.whatsapp = whatsapp
      ? 'Reconnect WhatsApp (Settings → Connections): its stored sign-in could not be used'
      : 'WhatsApp is not connected (Settings → Connections)';
  }

  return adapters;
}
