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
export type {
  IntegrationError,
  OutboundAdapters,
  OutboundDocument,
  OutboundEmail,
  SendResult,
  WhatsAppOutbound,
} from './outbound/types';
export { decryptCredentials, encryptCredentials } from './secrets';
export { deliverDemoEmail } from './inbound/demo';
export { createMailboxReader, graphTokenProvider, type InboundEnv } from './inbound/factory';
export {
  adminConsentUrl,
  GraphTokenProvider,
  graphClientState,
  redeemSignIn,
  signInUrl,
  verifiedDomains,
  verifyGraphClientState,
  type VerifiedSignIn,
} from './inbound/graph-auth';
export { createSubscription, renewSubscription, SUBSCRIPTION_LIFETIME_MS } from './inbound/graph';
export { ingestEmail, type IngestDeps, type IngestTarget } from './inbound/ingest';
export {
  archiveKind,
  archiveSentSenders,
  folderOf,
  readArchivePage,
  MAX_ARCHIVE_BYTES,
  type ArchiveKind,
  type ArchiveIssue,
} from './inbound/archive';
export {
  importArchivePage,
  storeHistoryEmail,
  UPLOAD_NOTE,
  type HistoryTarget,
  type OwnAddresses,
} from './inbound/history';
export {
  forwardExternalId,
  MSG_NOTE,
  NOT_UNWRAPPED_NOTE,
  parseForward,
  unwrapForwarded,
  type ForwardEnvelope,
  type ParsedForward,
  type UnwrapKind,
} from './inbound/forwarded';
export {
  ImapFlowMailbox,
  MemoryForwardingMailbox,
  type ForwardingFolder,
  type ForwardingMailbox,
  type ImapSettings,
} from './inbound/imap';
export { sanitizeEmailHtml } from './inbound/sanitize';
export type { InboundAttachment, InboundEmail, MailboxPage, MailboxReader } from './inbound/types';
export {
  MAX_FILE_BYTES,
  MAX_PAGES,
  preprocessFile,
  sniffMime,
  type FileKind,
  type PreparedFile,
  type PreprocessFailure,
} from './files/preprocess';
export {
  accountingLabel,
  createAccountingAdapter,
  createReceivablesReader,
  type ReceivablesReader,
} from './accounting/factory';
export { BillingInstructionExport, type BillingInstruction } from './accounting/export';
export type {
  AccountingAdapter,
  BillLine,
  PostedBill,
  ReceivableBalance,
  SupplierBill,
} from './accounting/types';
export { tmsDeepLink } from './tms/deep-link';
export { csvCells, csvDelimiter, headerRowIndex, readTables, type Table } from './files/table';
export {
  mappingInput,
  readTenderWorkbook,
  writeTenderOutput,
  type TenderOutput,
  type TenderSheet,
} from './files/tender-workbook';
export {
  FakeWhatsAppMediaClient,
  GraphWhatsAppMediaClient,
  parseWhatsAppWebhook,
  verifyWhatsAppSignature,
  type WhatsAppInboundEvent,
  type WhatsAppMediaClient,
} from './inbound/whatsapp-cloud';
export {
  fakeVesselPositions,
  type VesselPosition,
  type VesselPositionProvider,
  type VesselQuery,
} from './tracking/vessel-position';
export { locateInPdf, type PageText } from './files/locate';
