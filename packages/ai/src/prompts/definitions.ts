import type { z } from 'zod';
import { AdvisoryExtraction, AdvisoryExtractInput } from '../schemas/advisory';
import {
  KnowledgeAnswer,
  KnowledgeAnswerInput,
  KnowledgeQuery,
  KnowledgeQueryInput,
  LocationInput,
  LocationResolution,
  OcrInput,
  OcrText,
  ReminderDraft,
  ReminderDraftInput,
  PaymentReply,
  PaymentReplyInput,
  RuleProposal,
  RuleProposalInput,
  TenderCoverDraft,
  TenderCoverInput,
  TenderMapInput,
  TenderSheetMapping,
} from '../schemas/back-office';
import {
  AirWaybillExtraction,
  ArrivalNoticeExtraction,
  BillOfLadingExtraction,
  CertificateOfOriginExtraction,
  CommercialInvoiceExtraction,
  CorrectionDraft,
  CorrectionDraftInput,
  DeliveryOrderExtraction,
  DocumentExtractInput,
  DocumentIdentification,
  DocumentIdentifyInput,
  FieldLocationsAnswer,
  LocateFieldsInput,
  PackingListExtraction,
} from '../schemas/documents';
import {
  BriefDraft,
  BriefWriteInput,
  ChaseDraft,
  ChaseDraftInput,
  OwnerReplyInput,
  OwnerReplyIntent,
  ReportNarrative,
  ReportNarrativeInput,
} from '../schemas/chief';
import {
  ChargeCodeInput,
  ChargeCodeMapping,
  InvoiceExtraction,
  InvoiceExtractInput,
  SupplierQueryDraft,
  SupplierQueryInput,
} from '../schemas/invoices';
import {
  ConciergeReply,
  ConciergeReplyInput,
  FollowupDraft,
  FollowupDraftInput,
  QuoteOutcome,
  QuoteOutcomeInput,
} from '../schemas/sales';
import {
  QuestionDraft,
  QuestionInput,
  QuoteExtractInput,
  QuoteReplyDraft,
  QuoteReplyInput,
  QuoteRequestExtraction,
  RateObservationsExtraction,
  RateObservationsInput,
  RateReplyInput,
  RateReplyParse,
  RateRequestDraft,
  RateRequestInput,
} from '../schemas/quotes';
import { MilestoneExtraction, TrackingExtractInput } from '../schemas/tracking';
import {
  MessageClassification,
  MessageClassifyInput,
  MessageLinkInput,
  ShipmentLink,
} from '../schemas/message';

// Every prompt key with its input and output schemas (06 §10, the catalogue). The prompt files'
// front-matter names these schemas; the registry checks that they agree.

export const PROMPTS = {
  'document.locate_fields': {
    input: LocateFieldsInput,
    inputName: 'LocateFieldsInput',
    output: FieldLocationsAnswer,
    outputName: 'FieldLocationsAnswer',
  },
  'tracking.extract_milestones': {
    input: TrackingExtractInput,
    inputName: 'TrackingExtractInput',
    output: MilestoneExtraction,
    outputName: 'MilestoneExtraction',
  },
  'message.classify': {
    input: MessageClassifyInput,
    inputName: 'MessageClassifyInput',
    output: MessageClassification,
    outputName: 'MessageClassification',
  },
  'message.link_shipment': {
    input: MessageLinkInput,
    inputName: 'MessageLinkInput',
    output: ShipmentLink,
    outputName: 'ShipmentLink',
  },
  'document.identify_type': {
    input: DocumentIdentifyInput,
    inputName: 'DocumentIdentifyInput',
    output: DocumentIdentification,
    outputName: 'DocumentIdentification',
  },
  'document.extract.bill_of_lading': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: BillOfLadingExtraction,
    outputName: 'BillOfLadingExtraction',
  },
  'document.extract.air_waybill': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: AirWaybillExtraction,
    outputName: 'AirWaybillExtraction',
  },
  'document.extract.commercial_invoice': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: CommercialInvoiceExtraction,
    outputName: 'CommercialInvoiceExtraction',
  },
  'document.extract.packing_list': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: PackingListExtraction,
    outputName: 'PackingListExtraction',
  },
  'document.extract.certificate_of_origin': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: CertificateOfOriginExtraction,
    outputName: 'CertificateOfOriginExtraction',
  },
  'document.extract.arrival_notice': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: ArrivalNoticeExtraction,
    outputName: 'ArrivalNoticeExtraction',
  },
  'document.extract.delivery_order': {
    input: DocumentExtractInput,
    inputName: 'DocumentExtractInput',
    output: DeliveryOrderExtraction,
    outputName: 'DeliveryOrderExtraction',
  },
  'mismatch.draft_correction': {
    input: CorrectionDraftInput,
    inputName: 'CorrectionDraftInput',
    output: CorrectionDraft,
    outputName: 'CorrectionDraft',
  },
  'invoice.extract': {
    input: InvoiceExtractInput,
    inputName: 'InvoiceExtractInput',
    output: InvoiceExtraction,
    outputName: 'InvoiceExtraction',
  },
  'invoice.map_charge_codes': {
    input: ChargeCodeInput,
    inputName: 'ChargeCodeInput',
    output: ChargeCodeMapping,
    outputName: 'ChargeCodeMapping',
  },
  'invoice.draft_supplier_query': {
    input: SupplierQueryInput,
    inputName: 'SupplierQueryInput',
    output: SupplierQueryDraft,
    outputName: 'SupplierQueryDraft',
  },
  'chase.draft': {
    input: ChaseDraftInput,
    inputName: 'ChaseDraftInput',
    output: ChaseDraft,
    outputName: 'ChaseDraft',
  },
  'brief.write': {
    input: BriefWriteInput,
    inputName: 'BriefWriteInput',
    output: BriefDraft,
    outputName: 'BriefDraft',
  },
  'brief.parse_owner_reply': {
    input: OwnerReplyInput,
    inputName: 'OwnerReplyInput',
    output: OwnerReplyIntent,
    outputName: 'OwnerReplyIntent',
  },
  'report.write_narrative': {
    input: ReportNarrativeInput,
    inputName: 'ReportNarrativeInput',
    output: ReportNarrative,
    outputName: 'ReportNarrative',
  },
  'quote.extract_request': {
    input: QuoteExtractInput,
    inputName: 'QuoteExtractInput',
    output: QuoteRequestExtraction,
    outputName: 'QuoteRequestExtraction',
  },
  'quote.draft_question': {
    input: QuestionInput,
    inputName: 'QuestionInput',
    output: QuestionDraft,
    outputName: 'QuestionDraft',
  },
  'quote.draft_reply': {
    input: QuoteReplyInput,
    inputName: 'QuoteReplyInput',
    output: QuoteReplyDraft,
    outputName: 'QuoteReplyDraft',
  },
  'rates.draft_request': {
    input: RateRequestInput,
    inputName: 'RateRequestInput',
    output: RateRequestDraft,
    outputName: 'RateRequestDraft',
  },
  'rates.parse_reply': {
    input: RateReplyInput,
    inputName: 'RateReplyInput',
    output: RateReplyParse,
    outputName: 'RateReplyParse',
  },
  'advisory.extract': {
    input: AdvisoryExtractInput,
    inputName: 'AdvisoryExtractInput',
    output: AdvisoryExtraction,
    outputName: 'AdvisoryExtraction',
  },
  'rates.extract_observations': {
    input: RateObservationsInput,
    inputName: 'RateObservationsInput',
    output: RateObservationsExtraction,
    outputName: 'RateObservationsExtraction',
  },
  'followup.draft': {
    input: FollowupDraftInput,
    inputName: 'FollowupDraftInput',
    output: FollowupDraft,
    outputName: 'FollowupDraft',
  },
  'quote.classify_outcome': {
    input: QuoteOutcomeInput,
    inputName: 'QuoteOutcomeInput',
    output: QuoteOutcome,
    outputName: 'QuoteOutcome',
  },
  'concierge.reply': {
    input: ConciergeReplyInput,
    inputName: 'ConciergeReplyInput',
    output: ConciergeReply,
    outputName: 'ConciergeReply',
  },
  'reminder.draft': {
    input: ReminderDraftInput,
    inputName: 'ReminderDraftInput',
    output: ReminderDraft,
    outputName: 'ReminderDraft',
  },
  'payment.read_reply': {
    input: PaymentReplyInput,
    inputName: 'PaymentReplyInput',
    output: PaymentReply,
    outputName: 'PaymentReply',
  },
  'tender.map_columns': {
    input: TenderMapInput,
    inputName: 'TenderMapInput',
    output: TenderSheetMapping,
    outputName: 'TenderSheetMapping',
  },
  'tender.normalize_locations': {
    input: LocationInput,
    inputName: 'LocationInput',
    output: LocationResolution,
    outputName: 'LocationResolution',
  },
  'tender.draft_cover': {
    input: TenderCoverInput,
    inputName: 'TenderCoverInput',
    output: TenderCoverDraft,
    outputName: 'TenderCoverDraft',
  },
  'knowledge.rewrite_query': {
    input: KnowledgeQueryInput,
    inputName: 'KnowledgeQueryInput',
    output: KnowledgeQuery,
    outputName: 'KnowledgeQuery',
  },
  'knowledge.answer': {
    input: KnowledgeAnswerInput,
    inputName: 'KnowledgeAnswerInput',
    output: KnowledgeAnswer,
    outputName: 'KnowledgeAnswer',
  },
  'memory.propose_rule': {
    input: RuleProposalInput,
    inputName: 'RuleProposalInput',
    output: RuleProposal,
    outputName: 'RuleProposal',
  },
  'document.ocr_text': {
    input: OcrInput,
    inputName: 'OcrInput',
    output: OcrText,
    outputName: 'OcrText',
  },
} as const satisfies Record<
  string,
  { input: z.ZodType; inputName: string; output: z.ZodType; outputName: string }
>;

export type PromptKey = keyof typeof PROMPTS;
export type PromptInput<K extends PromptKey> = z.input<(typeof PROMPTS)[K]['input']>;
export type PromptOutput<K extends PromptKey> = z.output<(typeof PROMPTS)[K]['output']>;

export function isPromptKey(key: string): key is PromptKey {
  return Object.hasOwn(PROMPTS, key);
}
