// @marsa/crew: the crew members' pipelines (from M5) and what they share.
export { proposeApproval, type ProposeDeps } from './shared/propose';
export {
  AiUnavailable,
  followUps,
  processMessage,
  type CoordinatorDeps,
  type Downstream,
  type ProcessOutcome,
} from './operations-coordinator/process-message';
export { coordinatorSettings, isIgnoredSender } from './operations-coordinator/settings';
export {
  documentRefs,
  extractFile,
  type DocumentationDeps,
  type ExtractOutcome,
} from './documentation-officer/extract-file';
export { checkDocuments, displayValue, type CheckOutcome } from './documentation-officer/check-documents';
export {
  processInvoiceFile,
  type InvoiceOutcome,
  type PayablesDeps,
} from './accounts-payable/process-invoice';
export { prepareBatch } from './accounts-payable/batch';
export {
  askSupplierToCorrect,
  supplierQueryIssues,
  type AskSupplierResult,
} from './accounts-payable/ask-supplier';
export {
  scanRequirements,
  type ControllerDeps,
  type ScanOutcome,
} from './shipment-controller/scan-requirements';
export { composeAndSendBrief, type BriefOutcome, type ChiefDeps } from './chief-of-staff/brief';
export {
  handleOwnerReply,
  WHATSAPP_APPROVABLE,
  type OwnerReplyDeps,
  type OwnerReplyOutcome,
} from './chief-of-staff/owner-reply';
export { composeReport, periodEnd, periodLabel, type ReportDeps } from './chief-of-staff/report';
