// System email for internal sends only (D5): invites, password resets, report emails, operator alerts.
// It is reachable only through internalNotify, which refuses anyone who is not a tenant user or operator.

export interface MailRecipient {
  email: string;
  name: string | null;
}

export interface SystemMail {
  subject: string;
  text: string;
  html: string;
}

export interface SystemMailer {
  readonly id: string;
  send(to: MailRecipient, mail: SystemMail): Promise<void>;
}
