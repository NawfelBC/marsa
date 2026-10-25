import nodemailer, { type Transporter } from 'nodemailer';
import type { MailRecipient, SystemMail, SystemMailer } from './types';

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  password?: string;
  from: string;
}

/** SMTP mailer: Mailpit in development, Azure Communication Services Email in production (D5). */
export class SmtpMailer implements SystemMailer {
  readonly id = 'smtp';
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: config.user ? { user: config.user, pass: config.password ?? '' } : undefined,
    });
  }

  async send(to: MailRecipient, mail: SystemMail): Promise<void> {
    await this.transport.sendMail({
      from: this.config.from,
      to: to.name ? { name: to.name, address: to.email } : to.email,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  }
}
