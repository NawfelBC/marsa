// Every enum value in the data model, defined once (05-data-model conventions). The database schema,
// zod schemas, AI response schemas and the UI all import these lists.

export const ROLES = ['owner', 'manager', 'staff', 'operator'] as const;
export type Role = (typeof ROLES)[number];
export const CLIENT_ROLES = ['owner', 'manager', 'staff'] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

export const DEPARTMENTS = ['operations', 'sales', 'finance', 'management'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const CREW_MODES = ['off', 'draft_only', 'normal'] as const;
export type CrewMode = (typeof CREW_MODES)[number];

export const LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];
/** The interface's colour scheme, one preference per person (design/IMPLEMENTATION.md §6). */
export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];
/** The browser cookie holding the choice, read by the root layout so the first paint is right. */
export const THEME_COOKIE = 'marsa-theme';
/** Each theme's --bg, for the browser's address bar (meta theme-color). */
export const THEME_COLOR: Record<Theme, string> = { light: '#F2F1EE', dark: '#0F1012' };

export const MESSAGE_LANGUAGES = ['en', 'ar', 'mixed'] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number];

export const CONNECTION_KINDS = [
  'outlook',
  'gmail',
  'whatsapp',
  'zoho_books',
  'tms_export',
  'tms_mock',
  'demo_email',
  'whatsapp_simulator',
  // Emails forwarded by the client's staff to their alias on Marsa's shared mailbox (B102).
  'forwarding',
  // Past emails uploaded as a .zip of .eml files or an .mbox (M14): holds `upload` messages, never sends.
  'mail_import',
] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];
export const CONNECTION_STATUSES = ['connected', 'error', 'disconnected'] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const MAILBOX_PURPOSES = ['operations', 'quotes', 'accounts', 'general'] as const;
export type MailboxPurpose = (typeof MAILBOX_PURPOSES)[number];

export const ORGANIZATION_KINDS = [
  'customer',
  'shipper',
  'consignee',
  'carrier',
  'partner_agent',
  'supplier',
  'other',
] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

export const CHANNELS = ['email', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
export const DIRECTIONS_MESSAGE = ['inbound', 'outbound'] as const;
export type MessageDirection = (typeof DIRECTIONS_MESSAGE)[number];

export const MESSAGE_CLASSIFICATIONS = [
  'quote_request',
  'booking',
  'shipment_update',
  'document_submission',
  'supplier_invoice',
  'rate_reply',
  'customer_query',
  'complaint',
  'payment',
  'internal',
  'marketing',
  'other',
  // An outbound email that is a priced quote the forwarder sent (rate memory, M14); never for live mail.
  'quote_sent',
] as const;
export type MessageClassification = (typeof MESSAGE_CLASSIFICATIONS)[number];
export const LINK_METHODS = ['reference_match', 'thread', 'ai', 'manual'] as const;
export type LinkMethod = (typeof LINK_METHODS)[number];
/**
 * Where a stored message came from (M14): the live sync, a mailbox backfill, or an uploaded export.
 * Only `live` messages reach the crew; the others are read for rate memory only.
 */
export const MESSAGE_SOURCES = ['live', 'history', 'upload'] as const;
export type MessageSource = (typeof MESSAGE_SOURCES)[number];
export const MESSAGE_STATUSES = ['new', 'processed', 'needs_review', 'ignored', 'failed'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const CONVERSATION_STATES = ['open', 'needs_review', 'handed_over', 'closed'] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

export const FILE_SOURCES = ['email_attachment', 'whatsapp', 'upload', 'generated'] as const;
export type FileSource = (typeof FILE_SOURCES)[number];

export const MODES = ['sea_fcl', 'sea_lcl', 'air', 'road'] as const;
export type Mode = (typeof MODES)[number];
export const SHIPMENT_DIRECTIONS = ['import', 'export', 'cross_trade'] as const;
export type ShipmentDirection = (typeof SHIPMENT_DIRECTIONS)[number];
export const SHIPMENT_STAGES = [
  'quoted',
  'booked',
  'documents_pending',
  'in_transit',
  'arrived',
  'customs',
  'delivered',
  'closed',
  'cancelled',
] as const;
export type ShipmentStage = (typeof SHIPMENT_STAGES)[number];
export const STATUS_FLAGS = ['ok', 'attention', 'blocked'] as const;
export type StatusFlag = (typeof STATUS_FLAGS)[number];
export const CONTAINER_TYPES = [
  '20GP',
  '40GP',
  '40HC',
  '45HC',
  '20RF',
  '40RF',
  '20OT',
  '40OT',
  '20FR',
  '40FR',
] as const;
export type ContainerType = (typeof CONTAINER_TYPES)[number];

export const SHIPMENT_EVENT_KINDS = [
  'created',
  'email_linked',
  'document_received',
  'document_checked',
  'mismatch_flagged',
  'chase_drafted',
  'chase_sent',
  'stage_changed',
  'quote_drafted',
  'quote_sent',
  'invoice_received',
  'note',
  'approval_decided',
  'also_mentioned',
  'transport_milestone',
] as const;
export type ShipmentEventKind = (typeof SHIPMENT_EVENT_KINDS)[number];
export const ACTOR_TYPES = ['user', 'crew', 'system', 'external'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];
export const AUDIT_ACTOR_TYPES = ['user', 'crew', 'system', 'operator'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const REQUIREMENT_STATUSES = ['missing', 'received', 'verified', 'waived'] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const DOC_TYPES = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'commercial_invoice',
  'packing_list',
  'certificate_of_origin',
  'arrival_notice',
  'delivery_order',
  'supplier_invoice',
  'customer_invoice',
  'rate_sheet',
  'tender',
  'rate_reply',
  'booking_confirmation',
  'road_consignment_note',
  'insurance_certificate',
  'shipping_instructions',
  'export_declaration',
  'permit',
  'other',
] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const DOCUMENT_STATUSES = [
  'received',
  'extracting',
  'extracted',
  'needs_review',
  'failed',
  'verified',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const CHECK_KINDS = [
  'doc_crosscheck',
  'invoice_arithmetic',
  'invoice_vat',
  'invoice_trn',
  'invoice_duplicate',
  'invoice_vs_expected_cost',
  'invoice_currency',
  'margin_floor',
  'unbilled_cost',
  'quote_rules',
] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
export const CHECK_SUBJECTS = ['shipment', 'document', 'supplier_invoice', 'quote'] as const;
export type CheckSubject = (typeof CHECK_SUBJECTS)[number];
export const CHECK_RESULTS = ['pass', 'warn', 'fail'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
export const SEVERITIES = ['info', 'warn', 'crit'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const CHECK_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const CHECK_RESOLUTIONS = [
  'corrected_document',
  'accepted_difference',
  'requested_amendment',
  'false_positive',
] as const;
export type CheckResolution = (typeof CHECK_RESOLUTIONS)[number];

export const APPROVAL_KINDS = [
  'send_quote',
  'send_email',
  'send_whatsapp',
  'send_chase',
  'send_followup',
  'send_payment_reminder',
  'send_rate_requests',
  'post_supplier_invoice',
  'resolve_mismatch',
  'bill_unbilled_cost',
  'submit_tender',
  'link_message',
  // B281: a rate sheet that arrived by email, imported for pricing once a person approves (internal).
  'import_rate_sheet',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];
export const APPROVAL_PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type ApprovalPriority = (typeof APPROVAL_PRIORITIES)[number];
export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'executing',
  'executed',
  'failed',
  'expired',
  'cancelled',
  'copied',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
/** Statuses in which an approval's idempotency key is reserved (one live approval per natural key). */
export const APPROVAL_LIVE_STATUSES = [
  'pending',
  'approved',
  'executing',
] as const satisfies readonly ApprovalStatus[];
export const OUTBOUND_STATUSES = ['sent', 'failed'] as const;
export type OutboundStatus = (typeof OUTBOUND_STATUSES)[number];

export const MEMORY_KINDS = ['example', 'rule'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const RATE_SHEET_STATUSES = ['importing', 'active', 'expired', 'failed'] as const;
export type RateSheetStatus = (typeof RATE_SHEET_STATUSES)[number];
export const RATE_UNITS = [
  'per_kg',
  'per_cbm',
  'per_wm',
  'per_20',
  'per_40',
  'per_40hc',
  'per_shipment',
] as const;
export type RateUnit = (typeof RATE_UNITS)[number];
export const OBSERVATION_KINDS = ['sold', 'bought'] as const;
export type ObservationKind = (typeof OBSERVATION_KINDS)[number];
export const OBSERVATION_STATUSES = ['observed', 'confirmed', 'dismissed'] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];
export const OBSERVATION_SOURCE_KINDS = [
  'sent_quote_email',
  'sent_quote_attachment',
  'partner_reply',
  'carrier_offer',
  'rate_sheet_attachment',
] as const;
export type ObservationSourceKind = (typeof OBSERVATION_SOURCE_KINDS)[number];
export const IMPORT_SOURCES = ['outlook', 'gmail', 'upload'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];
export const IMPORT_STATUSES = ['running', 'done', 'failed'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export const CHARGE_BASES = ['per_shipment', 'per_container', 'per_kg', 'per_cbm', 'per_document'] as const;
export type ChargeBasis = (typeof CHARGE_BASES)[number];
export const VAT_CATEGORIES = ['standard', 'zero', 'exempt', 'out_of_scope'] as const;
export type VatCategory = (typeof VAT_CATEGORIES)[number];
export const MARGIN_SCOPES = ['default', 'mode', 'customer', 'lane'] as const;
export type MarginScope = (typeof MARGIN_SCOPES)[number];
export const MARKUP_TYPES = ['percent', 'fixed'] as const;
export type MarkupType = (typeof MARKUP_TYPES)[number];

export const QUOTE_STATUSES = [
  'extracting',
  'pricing',
  'needs_rates',
  'draft',
  'pending_approval',
  'sent',
  'won',
  'lost',
  'expired',
  'cancelled',
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_SOURCE_CHANNELS = ['email', 'whatsapp', 'manual', 'tender'] as const;
export type QuoteSourceChannel = (typeof QUOTE_SOURCE_CHANNELS)[number];

export const RATE_REQUEST_STATUSES = ['drafted', 'sent', 'partially_answered', 'answered', 'closed'] as const;
export type RateRequestStatus = (typeof RATE_REQUEST_STATUSES)[number];
/** `needs_pick` (B271): no contact of the supplier fits the leg and there is no default; not asked. */
export const RATE_RECIPIENT_STATUSES = ['pending', 'replied', 'declined', 'no_reply', 'needs_pick'] as const;
export type RateRecipientStatus = (typeof RATE_RECIPIENT_STATUSES)[number];
/** How a supplier's reply reached Marsa (B252): `simulated` only on demo companies. */
export const RATE_RESPONSE_SOURCES = ['email', 'pasted', 'screenshot', 'simulated'] as const;
export type RateResponseSource = (typeof RATE_RESPONSE_SOURCES)[number];

export const TENDER_STATUSES = [
  'uploaded',
  'parsing',
  'mapping_review',
  'pricing',
  'review',
  'completed',
  'failed',
] as const;
export type TenderStatus = (typeof TENDER_STATUSES)[number];
export const TENDER_LANE_SOURCES = ['rate_sheet', 'rate_request', 'manual', 'gap'] as const;
export type TenderLaneSource = (typeof TENDER_LANE_SOURCES)[number];

export const SUPPLIER_INVOICE_STATUSES = [
  'received',
  'checking',
  'flagged',
  'ready_to_post',
  'pending_approval',
  'posted',
  'rejected',
  'duplicate',
] as const;
export type SupplierInvoiceStatus = (typeof SUPPLIER_INVOICE_STATUSES)[number];
export const CUSTOMER_INVOICE_STATUSES = [
  'open',
  'partially_paid',
  'paid',
  'overdue',
  'disputed',
  'written_off',
] as const;
export type CustomerInvoiceStatus = (typeof CUSTOMER_INVOICE_STATUSES)[number];

export const KNOWLEDGE_SOURCE_KINDS = ['sop', 'customer_rule', 'faq', 'email_thread', 'other'] as const;
export type KnowledgeSourceKind = (typeof KNOWLEDGE_SOURCE_KINDS)[number];
export const KNOWLEDGE_SOURCE_STATUSES = ['processing', 'ready', 'failed'] as const;
export type KnowledgeSourceStatus = (typeof KNOWLEDGE_SOURCE_STATUSES)[number];

export const BRIEF_STATUSES = ['composed', 'sending', 'sent', 'failed', 'skipped'] as const;
export type BriefStatus = (typeof BRIEF_STATUSES)[number];
export const REPORT_PERIOD_KINDS = ['week', 'month'] as const;
export type ReportPeriodKind = (typeof REPORT_PERIOD_KINDS)[number];

export const AI_ERROR_KINDS = [
  'timeout',
  'rate_limited',
  'safety_block',
  'schema_invalid',
  'provider_error',
  'input_too_large',
  'auth',
  'budget_hold',
] as const;
export type AiErrorKind = (typeof AI_ERROR_KINDS)[number];
export const AI_TIERS = ['fast', 'smart', 'embed'] as const;
export type AiTier = (typeof AI_TIERS)[number];
export const JOB_EVENT_STATUSES = ['started', 'succeeded', 'failed', 'retrying'] as const;
export type JobEventStatus = (typeof JOB_EVENT_STATUSES)[number];
export const SERVICES = ['web', 'worker'] as const;
export type Service = (typeof SERVICES)[number];
export const ERROR_GROUP_STATUSES = ['open', 'resolved', 'ignored'] as const;
export type ErrorGroupStatus = (typeof ERROR_GROUP_STATUSES)[number];

export const LOCATION_KINDS = ['port', 'airport', 'inland', 'border'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export const USER_TOKEN_PURPOSES = ['invite', 'password_reset'] as const;
export type UserTokenPurpose = (typeof USER_TOKEN_PURPOSES)[number];

export const NOTIFICATION_KINDS = [
  'approval_assigned',
  'approval_failed',
  'mention',
  'crew_attention',
  'escalation',
  'system',
  'free_time',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Disruption Watch (M16): how a carrier advisory reached Marsa, and where its reading stands. */
export const ADVISORY_SOURCES = ['email', 'upload', 'pasted', 'seed'] as const;
export type AdvisorySource = (typeof ADVISORY_SOURCES)[number];
export const ADVISORY_STATUSES = ['reading', 'read', 'not_advisory', 'failed'] as const;
export type AdvisoryStatus = (typeof ADVISORY_STATUSES)[number];
