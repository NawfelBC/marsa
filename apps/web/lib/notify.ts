import 'server-only';
import { internalNotify, type InternalMessage, type NotifyResult } from '@marsa/integrations';
import { db, env, logger, mailer } from './server';

/** internalNotify with the app's services (D4). The only way the web app sends anything. */
export function notify(message: InternalMessage): Promise<NotifyResult> {
  return internalNotify(
    { db: db(), mailer: mailer(), operatorAlertEmail: env().OPERATOR_ALERT_EMAIL ?? null, log: logger() },
    message,
  );
}

/** Absolute URL inside the app for links in emails. */
export function appUrl(path: string): string {
  return new URL(path, env().APP_URL).toString();
}
