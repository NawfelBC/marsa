import 'server-only';
import type { InternalMessage, NotifyResult } from '@marsa/integrations';
import { env, notifier } from './server';

/** internalNotify with the app's services (D4). The only way the web app sends anything. */
export function notify(message: InternalMessage): Promise<NotifyResult> {
  return notifier().notify(message);
}

/** Absolute URL inside the app for links in emails. */
export function appUrl(path: string): string {
  return new URL(path, env().APP_URL).toString();
}
