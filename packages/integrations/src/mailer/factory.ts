import type { Env } from '@marsa/core/env';
import { FakeMailer } from './fake';
import { SmtpMailer } from './smtp';
import type { SystemMailer } from './types';

const LOCAL_SMTP = /^(localhost|127\.0\.0\.1|mailpit|::1)$/;

/** A local mail catcher (Mailpit in development and E2E): nothing sent to it leaves the machine. */
export function isLocalSmtp(host: string | undefined): boolean {
  return host !== undefined && LOCAL_SMTP.test(host);
}

/** The system mailer configured by the environment (MAILER_DRIVER). */
export function createSystemMailer(
  env: Pick<Env, 'MAILER_DRIVER' | 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASSWORD' | 'MAIL_FROM'>,
): SystemMailer {
  if (env.MAILER_DRIVER === 'fake') return new FakeMailer();
  if (!env.SMTP_HOST) throw new Error('SMTP_HOST is required when MAILER_DRIVER=smtp');
  return new SmtpMailer({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    from: env.MAIL_FROM ?? 'Marsa <no-reply@marsa.local>',
  });
}
