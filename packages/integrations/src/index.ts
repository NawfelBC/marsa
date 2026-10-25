// Root of @marsa/integrations: interfaces, factories and internalNotify. Concrete adapters live under
// `@marsa/integrations/adapters` and are not importable by apps (B12).
export { createSystemMailer } from './mailer/factory';
export { renderSystemEmail, type SystemEmailContent } from './mailer/template';
export type { MailRecipient, SystemMail, SystemMailer } from './mailer/types';
export {
  internalNotify,
  InternalNotifyRefused,
  type InternalChannel,
  type InternalMessage,
  type InternalRecipient,
  type NotifyDeps,
  type NotifyResult,
} from './notify/internal-notify';
