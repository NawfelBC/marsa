import type { Env } from '@marsa/core/env';
import { forTenant, systemContext, tenantsRepo, type Db } from '@marsa/db';
import { internalWhatsApp } from './whatsapp';
import type { Logger } from '@marsa/observability';
import { createSystemMailer, isLocalSmtp } from '../mailer/factory';
import { internalNotify, type InternalMessage, type NotifyResult } from './internal-notify';

export type NotifierEnv = Pick<
  Env,
  | 'MAILER_DRIVER'
  | 'SMTP_HOST'
  | 'SMTP_PORT'
  | 'SMTP_USER'
  | 'SMTP_PASSWORD'
  | 'MAIL_FROM'
  | 'OPERATOR_ALERT_EMAIL'
  | 'APP_URL'
  | 'ENCRYPTION_KEY'
>;

export interface Notifier {
  notify(message: InternalMessage): Promise<NotifyResult>;
}

/**
 * The app-facing handle for internal sends (D4). The mailer is created here and never handed out, so the
 * only way an app can send is `notify`, which validates every recipient first.
 */
export function createNotifier(options: { db: Db; env: NotifierEnv; log?: Logger }): Notifier {
  const deps = {
    db: options.db,
    mailer: createSystemMailer(options.env),
    deliverDemoEmail: options.env.MAILER_DRIVER === 'fake' || isLocalSmtp(options.env.SMTP_HOST),
    operatorAlertEmail: options.env.OPERATOR_ALERT_EMAIL ?? null,
    appUrl: options.env.APP_URL,
    log: options.log,
    // The tenant's own WhatsApp number sends its users' messages (the brief); the demo uses the simulator.
    whatsappFor: async (tenantId: string, traceId: string) => {
      const scope = forTenant(options.db, systemContext(tenantId, traceId));
      const tenant = await tenantsRepo.getTenant(scope);
      return internalWhatsApp({ scope, isDemo: tenant.isDemo, env: options.env, now: () => new Date() });
    },
  };
  return { notify: (message) => internalNotify(deps, message) };
}
