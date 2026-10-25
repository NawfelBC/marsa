// Concrete adapters: used by the factories and by tests, never imported by apps (B12).
export { FakeMailer } from '../mailer/fake';
export { SmtpMailer, type SmtpConfig } from '../mailer/smtp';
export { FakeStorage } from '../storage/fake';
export { LocalStorage } from '../storage/local';
export { DemoEmailAdapter, WhatsAppSimulatorAdapter } from '../outbound/demo';
export { GraphEmailAdapter, type GraphConfig } from '../outbound/graph';
export { WhatsAppCloudAdapter, type WhatsAppCloudConfig } from '../outbound/whatsapp-cloud';
