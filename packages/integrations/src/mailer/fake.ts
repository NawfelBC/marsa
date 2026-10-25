import type { MailRecipient, SystemMail, SystemMailer } from './types';

/** In-memory mailer for tests: every sent mail is kept in `outbox`. */
export class FakeMailer implements SystemMailer {
  readonly id = 'fake';
  readonly outbox: Array<{ to: MailRecipient; mail: SystemMail; at: Date }> = [];

  async send(to: MailRecipient, mail: SystemMail): Promise<void> {
    this.outbox.push({ to, mail, at: new Date() });
  }

  lastTo(email: string) {
    return [...this.outbox].reverse().find((m) => m.to.email.toLowerCase() === email.toLowerCase());
  }
}
