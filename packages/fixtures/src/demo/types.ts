import type { SeedContactRfq } from './supplier-contacts';
import type { FieldLocations } from '@marsa/core/xray';
import type { SeedFreeTimeAlert, SeedMilestone } from './tracking';
import type { SeedTrace } from './traces';
import type { AnchorOffset } from '@marsa/core/anchor';
import type { CrewRoleKey } from '@marsa/core/crew';
import type {
  ApprovalKind,
  ApprovalPriority,
  ApprovalStatus,
  CheckKind,
  CheckResult,
  CheckStatus,
  Department,
  DocType,
  DocumentStatus,
  MessageClassification,
  Mode,
  QuoteStatus,
  RequirementStatus,
  Severity,
  ShipmentDirection,
  ShipmentEventKind,
  ShipmentStage,
  StatusFlag,
  SupplierInvoiceStatus,
} from '@marsa/core/enums';
import type { DemoUser } from './identity';

// The demo dataset (09 §1.5–1.6) as plain data: organizations and users are referred to by key, every
// time is an offset from the anchor. The database seed resolves keys to ids and offsets to instants.

export type MailboxKey = 'quotes' | 'accounts' | 'operations';
export type UserKey = DemoUser['key'];

export interface SeedMessage {
  /** Local reference for documents attached to this message. */
  key?: string;
  subject: string;
  fromName: string;
  fromAddress: string;
  mailbox: MailboxKey;
  received: AnchorOffset;
  classification: MessageClassification;
  summary?: string;
  bodyText?: string;
  organization?: string;
  /** Linked by a person (a relink after the crew's link); the crew's reference match otherwise. */
  linkMethod?: 'manual';
}

export interface SeedDocument {
  docType: DocType;
  status: DocumentStatus;
  received: AnchorOffset;
  /** When extraction finished; null while still being read. */
  extracted: AnchorOffset | null;
  fields?: Record<string, unknown>;
  /** A full extraction (06 §10 shapes, with evidence); the cross-check runs over these. */
  extraction?: Record<string, unknown>;
  isDraft?: boolean;
  /** Key of the shipment message that carried it. */
  message?: string;
  filename: string;
  /** A committed fixture PDF behind the document (path under `committed/`); others show a sample page. */
  file?: string;
  /** Where the extraction's quotes sit on the page (FEATURES-WOW §3 X-ray). */
  locations?: FieldLocations;
}

export interface SeedRequirement {
  docType: DocType;
  alsoAccepts: DocType[];
  isDraft: boolean | null;
  label: string;
  requiredForStage: ShipmentStage;
  due: AnchorOffset | null;
  status: RequirementStatus;
  waivedReason?: string;
  lastChased?: AnchorOffset;
  chaseCount?: number;
  document?: SeedDocument;
}

export interface SeedEvent {
  kind: ShipmentEventKind;
  title: string;
  at: AnchorOffset;
  actor: 'system' | CrewRoleKey;
  /** The stage a `stage_changed` event moved the shipment to. */
  toStage?: ShipmentStage;
}

export interface SeedShipment {
  ref: string;
  mode: Mode;
  direction: ShipmentDirection;
  stage: ShipmentStage;
  statusFlag: StatusFlag;
  customer: string;
  shipper?: string;
  consignee?: string;
  carrier?: string;
  partner?: string;
  origin: [code: string, name: string];
  destination: [code: string, name: string];
  deliveryPlace?: string;
  currentLocation?: string;
  booked?: AnchorOffset;
  ready?: AnchorOffset;
  etd?: AnchorOffset;
  eta?: AnchorOffset;
  atd?: AnchorOffset;
  ata?: AnchorOffset;
  closed?: AnchorOffset;
  bookingNo?: string;
  mblNo?: string;
  hblNo?: string;
  awbNo?: string;
  containers: Array<{ number: string; type: string; seal?: string }>;
  pieces?: number;
  packageType?: string;
  grossWeightKg?: number;
  volumeCbm?: number;
  commodity?: string;
  incoterm?: string;
  isInsured: boolean;
  isHazardous: boolean;
  isRegulated: boolean;
  weBookedMainFreight: boolean;
  requirements: SeedRequirement[];
  otherDocuments: SeedDocument[];
  events: SeedEvent[];
  messages: SeedMessage[];
  /** Transport milestones read from carrier emails and notices (FEATURES-WOW §6). */
  milestones?: SeedMilestone[];
  /** Free-time alerts already sent (never sent twice). */
  freeTimeAlerts?: SeedFreeTimeAlert[];
  financials?: { billedMinor: number; costMinor: number };
}

export interface SeedApproval {
  key: string;
  crewRoleKey: CrewRoleKey;
  kind: ApprovalKind;
  title: string;
  summary: string;
  priority: ApprovalPriority;
  status: ApprovalStatus;
  created: AnchorOffset;
  decided?: AnchorOffset;
  decidedBy?: UserKey;
  decisionNote?: string;
  edited: boolean;
  shipment?: string;
  organization?: string;
  amountMinor?: number;
  currency?: string;
  department: Department;
  payload: Record<string, unknown>;
  confidence?: number;
  /** A pending approval's real draft (M4), resolved to ids when the seed is inserted. */
  draft?: SeedDraft;
  evidence?: Record<string, unknown>;
}

export interface SeedMessageDraft {
  to: Array<{ name: string; email: string }>;
  subject: string;
  body: string;
  mailbox: 'quotes' | 'accounts' | 'operations';
  language?: 'en' | 'ar';
}

/** What a seeded approval refers to; the dataset turns it into the kind's payload (core approval-kinds). */
export interface SeedDraft {
  /** A quote by number, or the pending quote of a customer. */
  quote?: { number: string } | { pendingOf: string };
  recommendedOptionId?: string;
  /** Supplier invoices by number. */
  invoices?: string[];
  /** The missing requirement a chase is about. */
  requirement?: { shipment: string; docType: DocType };
  /** The open cross-check (and document) a mismatch approval resolves. */
  mismatch?: { shipment: string; docType: DocType };
  message?: SeedMessageDraft;
}

export interface SeedQuote {
  number: string;
  customer: string;
  contactName?: string;
  mode: Mode;
  direction: ShipmentDirection;
  origin: [code: string, name: string];
  destination: [code: string, name: string];
  status: QuoteStatus;
  requestReceived: AnchorOffset;
  sent?: AnchorOffset;
  firstReplySeconds?: number;
  shipment?: string;
  request: SeedMessage;
  /** The customer's messages in the quote's thread after it went out ("asked for a 2nd option"). */
  replies?: SeedMessage[];
  options: Array<Record<string, unknown>>;
  chargeableWeightKg?: number;
  cargo: Record<string, unknown>;
  /** The cargo's ready date (stored in `cargo.readyDate` as a local date, shifted with the anchor). */
  readyDate?: AnchorOffset;
  /** The option the customer accepted (won quotes). */
  selectedOptionIndex?: number;
  /** Source quotes of extracted values, highlighted in the original request (02 §2.5.2). */
  extractedEvidence?: Record<string, unknown>;
  validUntil?: AnchorOffset;
  outcomeAt?: AnchorOffset;
  /** Why a lost quote was lost ("price", "transit_time", "other"). */
  outcomeReason?: string;
  /** Priced by a person instead of the Pricing Officer (hazardous, oversize, no rate). */
  handedToPerson?: string;
  followupCount?: number;
  lastFollowupAt?: AnchorOffset;
  /** Checks run on the quote (rates valid, hazardous, chargeable weight, margin floor). */
  checks?: Array<{
    kind: 'quote_rules' | 'margin_floor';
    field: string;
    message: string;
    details?: Record<string, unknown>;
  }>;
}

/** A partner rate request (Procurement Officer) with the replies received so far. */
export interface SeedRateRequest {
  ref: string;
  /** The pending quote of a customer it prices. */
  quoteOf: string;
  lane: Record<string, unknown>;
  cargo: Record<string, unknown>;
  status: 'sent' | 'partially_answered' | 'answered';
  created: AnchorOffset;
  deadline: AnchorOffset;
  recipients: Array<{
    partner: string;
    status: 'pending' | 'replied';
    reply?: {
      message: SeedMessage;
      lines: Array<{ description: string; amountMinor: number; currency: string; basis: string }>;
      totalMinor: number;
      currency: string;
      transitDays: number;
      validUntilDay: number;
      conditions: string | null;
      isBest: boolean;
    };
  }>;
}

export interface SeedInvoiceLine {
  description: string;
  quantity: number;
  /** The unit printed beside the quantity ("h"), when there is one. */
  unit?: string | null;
  unitPriceMinor: number;
  amountMinor: number;
  /** Percent (5 = 5%); null when VAT shows only in the total. */
  vatRate: number | null;
  chargeCode: string | null;
}

export interface SeedInvoice {
  invoiceNumber: string;
  supplier: string;
  currency: string;
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
  lines: SeedInvoiceLine[];
  supplierTrn: string | null;
  shipment?: string;
  status: SupplierInvoiceStatus;
  received: AnchorOffset;
  checked: AnchorOffset;
  invoiceDate: AnchorOffset;
  dueDays: number;
  posted?: AnchorOffset;
  /** Why a flagged invoice was rejected (the October history's resolved flags). */
  rejectedReason?: string;
  /** When its flags were settled (the supplier corrected it): the report's "errors caught". */
  resolved?: AnchorOffset;
  /** The quote whose cost lines the invoice is compared with (Q-1101 for INV-20931). */
  quote?: string;
  /** Expected cost lines given directly, when no seeded quote carries them. */
  expected?: Array<{ chargeCode: string | null; description: string; amountMinor: number; currency: string }>;
}

export interface SeedCheck {
  kind: CheckKind;
  shipment: string;
  field: string;
  result: CheckResult;
  severity: Severity;
  status: CheckStatus;
  message: string;
  details: Record<string, unknown>;
  created: AnchorOffset;
  /** When a resolved check was corrected (defaults to 20 minutes ago). */
  resolved?: AnchorOffset;
}

export interface SeedTask {
  role: CrewRoleKey;
  action: string;
  at: AnchorOffset;
  summary: string;
  feed?: boolean;
  context?: string;
  subjectType?: string;
  subjectRef?: string;
  /** Today's tasks before 07:00: placed by the clock (atClock), and left out while later than "now". */
  clock?: boolean;
}

/** A WhatsApp conversation today (09 §1.5 Customer Service Officer: 38 chats, 4 handed to staff). */
export interface SeedChat {
  /** The executed `send_whatsapp` approval that carried the reply. */
  approvalKey: string;
  organization: string;
  contactName: string;
  phone: string;
  language: 'en' | 'ar';
  received: AnchorOffset;
  question: string;
  reply: string;
  sent: AnchorOffset;
  handedOver: boolean;
}

/** A customer gone quiet with the check-in the Sales Coordinator drafted (09 §1.5 Quotes). */
export interface SeedCheckin {
  organization: string;
  perMonth: number;
  usually: string;
  usualLane: string | null;
  lastShipment: AnchorOffset;
  daysSinceLast: number;
  lostVolume: 'high' | 'medium' | 'low';
  draft: { subject: string; body: string; language: 'en' | 'ar'; to: string | null };
  created: AnchorOffset;
}

/** An invoice to a customer (accounts receivable, 09 §1.6: ~450, ~40 overdue). */
export interface SeedCustomerInvoice {
  number: string;
  customer: string;
  shipment?: string;
  issued: AnchorOffset;
  dueDays: number;
  currency: string;
  totalMinor: number;
  balanceMinor: number;
  status: 'open' | 'partially_paid' | 'paid' | 'overdue' | 'disputed';
  /** The billed lines, when the demo needs them (the Cost Controller compares them with the costs). */
  lines?: Array<{ description: string; chargeCode: string | null; amountMinor: number }>;
  /** Payment reminders the Credit Controller sent before today: how many, and the last one. */
  reminders?: { count: number; last: AnchorOffset };
  /** When a paid invoice was paid (its last update), when the demo needs it. */
  paid?: AnchorOffset;
}

/** What the crew learnt (09 §1.6 memory items): examples from edits, rules confirmed by a manager. */
export interface SeedMemory {
  crewRoleKey: CrewRoleKey;
  promptKey: string;
  kind: 'example' | 'rule';
  title: string;
  instruction?: string;
  before?: unknown;
  after?: unknown;
  organization?: string;
  action?: Record<string, unknown>;
  evidence?: string;
  created: AnchorOffset;
  /** Rules: who confirmed it (null while it waits for confirmation). */
  confirmedBy?: UserKey | null;
  useCount: number;
}

export interface DemoDataset {
  shipments: SeedShipment[];
  approvals: SeedApproval[];
  quotes: SeedQuote[];
  rateRequests: SeedRateRequest[];
  /** Per-leg contacts (B271): the door-to-door request whose legs went to three people. */
  contactRfq: SeedContactRfq;
  invoices: SeedInvoice[];
  checks: SeedCheck[];
  /** Crew task and activity audit rows. */
  tasks: SeedTask[];
  chats: SeedChat[];
  checkins: SeedCheckin[];
  customerInvoices: SeedCustomerInvoice[];
  memory: SeedMemory[];
  /** Recorded traces of the crew's latest tasks (Live, Replay). */
  traces: SeedTrace[];
}
