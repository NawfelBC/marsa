// Root of @marsa/integrations: interfaces, factories and the internal notifier. Concrete adapters live
// under `@marsa/integrations/adapters` and are not importable by apps (B12). The system mailer is not
// exported at all: apps send internal mail only through the notifier (D4).
export { renderSystemEmail, type SystemEmailContent } from './mailer/template';
export {
  InternalNotifyRefused,
  type InternalChannel,
  type InternalMessage,
  type InternalRecipient,
  type NotifyResult,
} from './notify/internal-notify';
export { createNotifier, type Notifier, type NotifierEnv } from './notify/notifier';
export { createStorage } from './storage/factory';
export type { FileStorage, StoredObject } from './storage/types';
export { createOutboundAdapters, type OutboundEnv } from './outbound/factory';
export type { IntegrationError, OutboundAdapters, OutboundEmail, SendResult } from './outbound/types';
export { decryptCredentials, encryptCredentials } from './secrets';
