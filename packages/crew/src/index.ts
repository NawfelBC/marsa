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
export {
  advisoryImpact,
  advisoryOf,
  draftAdvisoryActions,
  readAdvisory,
  type ReadAdvisoryOutcome,
} from './shipment-controller/advisories';
export { composeAndSendBrief, type BriefOutcome, type ChiefDeps } from './chief-of-staff/brief';
export {
  handleOwnerReply,
  WHATSAPP_APPROVABLE,
  type OwnerReplyDeps,
  type OwnerReplyOutcome,
} from './chief-of-staff/owner-reply';
export { composeReport, sendReportToOwner, type ReportDeps } from './chief-of-staff/report';
export {
  priceQuoteRequest,
  dryRunQuote,
  priceLane,
  type DryRunResult,
  type LanePricing,
  askCustomerAboutQuote,
  chargeableFor,
  dayText,
  factsOf,
  type PricingDeps,
  type PricingOutcome,
} from './pricing-officer/price-quote';
export { priceFromPartnerRates } from './pricing-officer/partner-rates';
export {
  proposeEmailedSheet,
  type EmailedSheetDeps,
  type EmailedSheetOutcome,
} from './pricing-officer/emailed-sheet';
export { redraftForRule, type RedraftOutcome } from './pricing-officer/redraft';
export {
  requestRates,
  replanRates,
  pickForLegs,
  addSupplierToBatch,
  changeRecipientContact,
  routeBaseOf,
  requestCargoOf,
  writtenRequest,
  deadlineText,
  type ProcurementDeps,
  type RequestRatesOutcome,
} from './procurement-officer/request-rates';
export { useOffer, type UseOfferOutcome } from './procurement-officer/choose';
export { compareRequest, ownTariffCost, planOf } from './procurement-officer/compare';
export { offerFromParse, offerOfResponse, observationOfOffer } from './procurement-officer/offer';
export { parseRateReply, rateRequestRefOf, type ParseReplyOutcome } from './procurement-officer/parse-reply';
export { chaseSlowPartners, noRepliesClosed, noRepliesYet } from './procurement-officer/deadlines';
export {
  draftFollowups,
  expireQuotes,
  longDay,
  sentWords,
  type SalesDeps,
} from './sales-coordinator/followups';
export { handleQuoteReply, quoteNumbersIn, type QuoteReplyOutcome } from './sales-coordinator/replies';
export { reviewCheckin, scanQuietCustomers, type ReviewCheckinResult } from './sales-coordinator/dormant';
export { answerWhatsApp, type ConciergeDeps, type ConciergeOutcome } from './customer-service-officer/answer';
export { reviewShipment, scanClosing, type CostDeps } from './cost-controller/review';
export {
  remindCustomer,
  scanOverdue,
  syncBalances,
  type CreditDeps,
  type CustomerOutcome,
  type ScanResult,
} from './credit-controller/reminders';
export { readPaymentReply, type ReplyOutcome } from './credit-controller/replies';
export { statementPdf } from './credit-controller/statement';
export {
  buildOutput,
  parseTender,
  priceTender,
  type ParseOutcome,
  type PriceOutcome,
  type TenderDeps,
} from './tender-analyst/pipeline';
export { fillGapFromReply, sendGapsToPartners, type GapsOutcome } from './tender-analyst/gaps';
export { prepareSubmission, type SubmitOutcome } from './tender-analyst/submit';
export { ingestSource, type IngestOutcome, type KnowledgeDeps } from './knowledge-officer/ingest';
export { askQuestion, type AskOutcome, type Citation } from './knowledge-officer/ask';
export { proposeRules, type MemoryDeps } from './memory/propose';
export {
  backToGrowth,
  priceTenderFile,
  showFullPackage,
  FULL_CREW,
  DEMO_TENDER_NAME,
  type FullOutcome,
} from './demo/full-package';
export {
  routeInboundWhatsApp,
  type InboundRoute,
  type InboundSend,
  type InboundWhatsApp,
} from './shared/whatsapp-inbound';
export { crewTask, emitCrewEvent, recordTask, type CrewTask, type CrewEventInput } from './shared/live';
export {
  emailTrackingSource,
  fakeTrackingSource,
  type MilestoneReport,
  type TrackingSource,
  type TrackingTrigger,
} from './tracking/source';
export { readTracking, recordReport, type RecordOutcome, type TrackingDeps } from './tracking/record';
export {
  scanFreeTime,
  shipmentClocks,
  type FreeTimeDeps,
  type FreeTimeOutcome,
} from './tracking/free-time-scan';
export {
  processHistoryMessage,
  counterpartOf,
  type HistoryDeps,
  type HistoryOutcome,
} from './rate-memory/history';
export { observeRates, type ObserveDeps, type ObserveOutcome } from './rate-memory/observe';
export { shadowReportPdf, type ShadowReportInput } from './rate-memory/shadow-pdf';
export {
  deliverSupplierReply,
  planSupplierReplies,
  renderAttachment,
  simulatedReplyText,
  type AttachmentSpec,
  type PlannedReply,
  type ReplyPace,
  type ReplyScript,
} from './demo/supplier-replies';
