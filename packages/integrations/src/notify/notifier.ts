import type { Env } from '@marsa/core/env';
import type { Db } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import { createSystemMailer } from '../mailer/factory';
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
    operatorAlertEmail: options.env.OPERATOR_ALERT_EMAIL ?? null,
    log: options.log,
  };
  return { notify: (message) => internalNotify(deps, message) };
}
