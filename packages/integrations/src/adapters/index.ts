// Concrete adapters: used by the factories and by tests, never imported by apps (B12).
export { FakeMailer } from '../mailer/fake';
export { SmtpMailer, type SmtpConfig } from '../mailer/smtp';
