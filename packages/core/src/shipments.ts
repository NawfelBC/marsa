import type { CrewRoleKey } from './crew';
import type {
  ApprovalKind,
  CheckResult,
  DocType,
  Mode,
  RequirementStatus,
  ShipmentDirection,
  ShipmentStage,
  StatusFlag,
} from './enums';
import { clockTime, sameLocalDay, shortDate } from './metrics';

// How a shipment is described on screen (02 §2.6, 09 §1.5): labels, the status chip, who handles it and
// how urgent it is. Pure: the database supplies the facts, this decides the words.

export type ChipTone = 'accent' | 'warn' | 'crit' | 'ok' | 'info' | 'muted';

export interface ContainerLike {
  number?: string | null;
  type: string;
}

const REEFER = new Set(['20RF', '40RF']);

/** Sea sub-type shown after "Sea": FCL, LCL, Reefer (reefer equipment) or Breakbulk (no containers, breakbulk cargo). */
function seaKind(mode: Mode, containers: ContainerLike[], packageType: string | null): string {
  if (packageType === 'breakbulk') return 'Breakbulk';
  if (containers.some((c) => REEFER.has(c.type))) return 'Reefer';
  return mode === 'sea_lcl' ? 'LCL' : 'FCL';
}

/**
 * Mode labels: `full` "Sea · FCL" (tables), `compact` "Sea FCL" (detail lines), `short` "Reefer" / "Air"
 * (mobile cards, where the route follows).
 */
export function modeLabel(
  mode: Mode,
  containers: ContainerLike[] = [],
  packageType: string | null = null,
  style: 'full' | 'compact' | 'short' = 'full',
): string {
  if (mode === 'air') return 'Air';
  if (mode === 'road') return 'Road';
  const kind = seaKind(mode, containers, packageType);
  if (style === 'short') return kind === 'FCL' ? 'Sea' : kind;
  return style === 'full' ? `Sea · ${kind}` : `Sea ${kind}`;
}

const EQUIPMENT_NAMES: Record<string, string> = {
  '20GP': '20ft',
  '40GP': '40ft',
  '40HC': '40ft high cube',
  '45HC': '45ft high cube',
  '20RF': '20ft reefer',
  '40RF': '40ft reefer',
  '20OT': '20ft open top',
  '40OT': '40ft open top',
  '20FR': '20ft flat rack',
  '40FR': '40ft flat rack',
};

/** "1 × 40ft high cube"; mixed or several containers use the short codes ("3 × 40HC, 1 × 20GP"). */
export function equipmentLabel(containers: ContainerLike[]): string | null {
  if (containers.length === 0) return null;
  const counts = new Map<string, number>();
  for (const c of containers) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  if (counts.size === 1 && containers.length === 1) {
    const type = containers[0]!.type;
    return `1 × ${EQUIPMENT_NAMES[type] ?? type}`;
  }
  return [...counts].map(([type, n]) => `${n} × ${type}`).join(', ');
}

/** "MSCU 6612083": owner code and serial split for reading. */
export function formatContainerNumber(value: string): string {
  const v = value.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{4}\d{7}$/.test(v) ? `${v.slice(0, 4)} ${v.slice(4)}` : v;
}

export function routeLabel(origin: string | null, destination: string | null): string {
  return `${origin ?? '?'} → ${destination ?? '?'}`;
}

export interface KeyDateInput {
  mode: Mode;
  direction: ShipmentDirection;
  stage: ShipmentStage;
  etd: Date | null;
  eta: Date | null;
  atd: Date | null;
  ata: Date | null;
  readyAt: Date | null;
  currentLocation: string | null;
}

export interface KeyDate {
  kind: 'eta' | 'etd' | 'ready' | 'location' | 'none';
  /** The instant the list sorts by (null for a location or no date). */
  at: Date | null;
  /** Table label: "ETA 29 Oct", "ETD 30 Oct", "Ready 29 Oct", "Batha border". */
  label: string;
  /** Sentence label: "Arrives 29 Oct", "Sails 30 Oct", "Departs 28 Oct", "Ready 29 Oct", "At Batha border". */
  phrase: string;
}

const BEFORE_DEPARTURE: ShipmentStage[] = ['quoted', 'booked', 'documents_pending'];

/**
 * The date that matters next: the cargo-ready date for a quote, a road shipment's current location while
 * it is on the road, the departure for exports that have not left, otherwise the arrival.
 */
export function keyDate(input: KeyDateInput, timeZone: string): KeyDate {
  if (input.stage === 'quoted' && input.readyAt) {
    const d = shortDate(input.readyAt, timeZone);
    return { kind: 'ready', at: input.readyAt, label: `Ready ${d}`, phrase: `Ready ${d}` };
  }
  if (input.mode === 'road' && input.currentLocation && ['in_transit', 'customs'].includes(input.stage)) {
    return {
      kind: 'location',
      at: null,
      label: input.currentLocation,
      phrase: `At ${input.currentLocation}`,
    };
  }
  const departing = input.direction !== 'import' && BEFORE_DEPARTURE.includes(input.stage) && input.etd;
  if (departing) {
    const d = shortDate(input.etd!, timeZone);
    const verb = input.mode === 'sea_fcl' || input.mode === 'sea_lcl' ? 'Sails' : 'Departs';
    return { kind: 'etd', at: input.etd, label: `ETD ${d}`, phrase: `${verb} ${d}` };
  }
  const arrival = input.ata ?? input.eta;
  if (arrival) {
    const d = shortDate(arrival, timeZone);
    return { kind: 'eta', at: arrival, label: `ETA ${d}`, phrase: `Arrives ${d}` };
  }
  if (input.etd) {
    const d = shortDate(input.etd, timeZone);
    return { kind: 'etd', at: input.etd, label: `ETD ${d}`, phrase: `Departs ${d}` };
  }
  return { kind: 'none', at: null, label: '—', phrase: 'No date yet' };
}

export interface RequirementLike {
  docType: DocType;
  label: string;
  status: RequirementStatus;
  requiredForStage: ShipmentStage;
  dueAt: Date | null;
  lastChasedAt: Date | null;
}

/** Received (or verified) of required (not waived), the "5 / 7" on lists. */
export function documentCounts(requirements: Pick<RequirementLike, 'status'>[]): {
  received: number;
  required: number;
} {
  const required = requirements.filter((r) => r.status !== 'waived');
  return {
    received: required.filter((r) => r.status === 'received' || r.status === 'verified').length,
    required: required.length,
  };
}

export interface ShipmentStateInput {
  stage: ShipmentStage;
  statusFlag: StatusFlag;
  requirements: RequirementLike[];
  /** Open document cross-checks on the shipment. */
  openMismatches: Array<{ result: CheckResult; field: string | null; docType: DocType | null }>;
  /** Pending approvals tied to the shipment. */
  pendingApprovals: Array<{ kind: ApprovalKind; crewRoleKey: CrewRoleKey }>;
  ata: Date | null;
  now: Date;
  /**
   * The most pressing free-time clock (FEATURES-WOW §6.2): days left to the last free day (negative when
   * over), within the tenant's alert window. Null or absent: no clock is close.
   */
  freeTime?: { daysLeft: number; container: string } | null;
}

export interface ShipmentState {
  /** Status chip on lists ("Invoice missing", "On track"). */
  label: string;
  /** Longer wording for Mission Control's "Needs" column ("Commercial invoice missing"). */
  needs: string;
  /** One-word chip for narrow lists ("Missing doc", "Weight", "Customs"). */
  short: string;
  tone: ChipTone;
  handledBy: CrewRoleKey;
  /**
   * 1 blocking document missing · 2 failed document check · 3 waiting for an approval · 4 papers
   * requested · 5 low-severity mismatch · null nothing open. Ranks 1–4 are "needs attention" (B32).
   */
  urgency: 1 | 2 | 3 | 4 | 5 | null;
}

const SHORT_DOC: Partial<Record<DocType, string>> = {
  commercial_invoice: 'Invoice',
  packing_list: 'Packing list',
  bill_of_lading: 'B/L',
  air_waybill: 'AWB',
  certificate_of_origin: 'Certificate of origin',
  delivery_order: 'Delivery order',
  booking_confirmation: 'Booking',
  insurance_certificate: 'Insurance',
};

const FIELD_NAMES: Record<string, string> = {
  gross_weight: 'Weight',
  net_weight: 'Net weight',
  packages: 'Carton',
  pieces: 'Piece',
  consignee: 'Consignee',
  description: 'Description',
  container_number: 'Container',
};

const CUSTOMS_DOCS = new Set<DocType>(['export_declaration', 'commercial_invoice', 'certificate_of_origin']);

const APPROVAL_STATE: Partial<Record<ApprovalKind, { label: string; needs: string; short: string }>> = {
  send_quote: { label: 'Quote awaiting approval', needs: 'Quote awaiting approval', short: 'Quote' },
  send_chase: { label: 'Chase awaiting approval', needs: 'Chase awaiting approval', short: 'Chase' },
  send_email: { label: 'Reply awaiting approval', needs: 'Reply awaiting approval', short: 'Reply' },
};

/** Whether a requirement is overdue or blocks the stage the shipment is in or entering. */
function isPressing(r: RequirementLike, now: Date): boolean {
  return r.status === 'missing' && r.dueAt !== null && r.dueAt <= now;
}

/**
 * Missing requirements, most pressing first: overdue before not yet due, then the earliest due date,
 * then the usual document order, so the words never depend on database row order.
 */
function missingInOrder(requirements: RequirementLike[], now: Date): RequirementLike[] {
  const far = Number.MAX_SAFE_INTEGER;
  return requirements
    .filter((r) => r.status === 'missing')
    .sort(
      (a, b) =>
        Number(isPressing(b, now)) - Number(isPressing(a, now)) ||
        (a.dueAt?.getTime() ?? far) - (b.dueAt?.getTime() ?? far) ||
        documentOrder(a.docType) - documentOrder(b.docType),
    );
}

/** The status chip, who handles the shipment and its urgency: the most important open issue first. */
export function shipmentState(input: ShipmentStateInput, timeZone: string): ShipmentState {
  const missing = missingInOrder(input.requirements, input.now);
  const pressing = missing.filter((r) => isPressing(r, input.now));
  const fail = input.openMismatches.find((m) => m.result === 'fail');
  const warn = input.openMismatches.find((m) => m.result === 'warn');
  const approval = input.pendingApprovals.find((a) => APPROVAL_STATE[a.kind]);

  if (input.statusFlag === 'blocked' && pressing[0]) {
    const doc = pressing[0];
    return {
      label: `${SHORT_DOC[doc.docType] ?? doc.label} missing`,
      needs: `${doc.label} missing`,
      short: 'Missing doc',
      tone: 'crit',
      handledBy: 'shipment_controller',
      urgency: 1,
    };
  }
  // Free time running out costs money every day: the last free day or later is as urgent as a blocker.
  const free = input.freeTime;
  if (free && free.daysLeft <= 0) {
    const over = -free.daysLeft;
    return {
      label: over === 0 ? 'Last free day' : `${over} ${over === 1 ? 'day' : 'days'} over free time`,
      needs: over === 0 ? `Last free day for ${free.container}` : `${free.container} past its free time`,
      short: 'Free time',
      tone: 'crit',
      handledBy: 'shipment_controller',
      urgency: 1,
    };
  }
  if (fail) {
    return {
      label: 'Mismatch',
      needs: mismatchWording(fail),
      short: mismatchField(fail),
      tone: 'warn',
      handledBy: 'documentation_officer',
      urgency: 2,
    };
  }
  // A pending approval tied to the shipment always qualifies (D13), whatever its flag.
  if (approval) {
    const words = APPROVAL_STATE[approval.kind]!;
    return { ...words, tone: 'accent', handledBy: approval.crewRoleKey, urgency: 3 };
  }
  // One free day left needs someone today; two or more is "coming up" (B180, the design's Home).
  const ending = free
    ? ({
        label: `${free.daysLeft} ${free.daysLeft === 1 ? 'day' : 'days'} free`,
        needs: `Free time ending for ${free.container}`,
        short: 'Free time',
        tone: 'warn',
        handledBy: 'shipment_controller',
      } as const)
    : null;
  if (ending && free!.daysLeft === 1) return { ...ending, urgency: 4 };
  if (input.statusFlag !== 'ok' && pressing.length > 0) {
    const customs = pressing.some((r) => CUSTOMS_DOCS.has(r.docType) || r.requiredForStage === 'customs');
    return {
      label: customs ? 'Customs papers' : 'Documents missing',
      needs: customs ? 'Customs papers requested' : 'Documents requested',
      short: customs ? 'Customs' : 'Papers',
      tone: 'warn',
      handledBy: 'shipment_controller',
      urgency: 4,
    };
  }
  if (warn) {
    return {
      label: 'Mismatch',
      needs: mismatchWording(warn),
      short: mismatchField(warn),
      tone: 'warn',
      handledBy: 'documentation_officer',
      urgency: 5,
    };
  }
  if (input.statusFlag !== 'ok') {
    // Flagged with no open issue the data explains (e.g. set by a person): still needs attention (D13).
    return {
      label: 'Needs attention',
      needs: 'Needs attention',
      short: 'Attention',
      tone: input.statusFlag === 'blocked' ? 'crit' : 'warn',
      handledBy: 'operations_coordinator',
      urgency: 4,
    };
  }
  if (ending) return { ...ending, urgency: 5 };
  if (pressing[0]) {
    // Overdue paperwork on an unflagged shipment: shown, but not "needs attention" until flagged.
    const doc = pressing[0];
    return {
      label: `${SHORT_DOC[doc.docType] ?? doc.label} overdue`,
      needs: `${doc.label} overdue`,
      short: 'Overdue',
      tone: 'warn',
      handledBy: 'shipment_controller',
      urgency: 5,
    };
  }
  if (input.stage === 'delivered') {
    const today = input.ata !== null && sameLocalDay(input.ata, input.now, timeZone);
    return {
      label: today ? 'Delivered today' : 'Delivered',
      needs: 'Delivered',
      short: 'Delivered',
      tone: 'ok',
      handledBy: 'operations_coordinator',
      urgency: null,
    };
  }
  if (missing.some((r) => r.lastChasedAt !== null)) {
    return {
      label: 'Waiting for shipper',
      needs: 'Waiting for shipper',
      short: 'Waiting',
      tone: 'muted',
      handledBy: 'shipment_controller',
      urgency: null,
    };
  }
  if (input.stage === 'booked') {
    return {
      label: 'Booking confirmed',
      needs: 'Booking confirmed',
      short: 'Booked',
      tone: 'info',
      handledBy: 'operations_coordinator',
      urgency: null,
    };
  }
  if (input.stage === 'quoted') {
    return {
      label: 'Quote sent',
      needs: 'Quote sent',
      short: 'Quote sent',
      tone: 'accent',
      handledBy: 'pricing_officer',
      urgency: null,
    };
  }
  return {
    label: 'On track',
    needs: 'On track',
    short: 'On track',
    tone: 'ok',
    handledBy: 'operations_coordinator',
    urgency: null,
  };
}

function mismatchField(m: { field: string | null }): string {
  return m.field ? (FIELD_NAMES[m.field] ?? 'Mismatch') : 'Mismatch';
}

function mismatchWording(m: { field: string | null; docType: DocType | null }): string {
  const field = m.field ? (FIELD_NAMES[m.field] ?? 'Value') : 'Value';
  const doc = m.docType ? (SHORT_DOC[m.docType] ?? 'documents') : 'documents';
  return `${field} mismatch on ${doc}`;
}

/** Whether the shipment belongs in "needs attention" (urgency 1–4, B32). */
export function needsAttention(state: Pick<ShipmentState, 'urgency'>): boolean {
  return state.urgency !== null && state.urgency <= 4;
}

const STAGE_PURPOSE: Record<ShipmentStage, string> = {
  quoted: 'the quote',
  booked: 'booking',
  documents_pending: 'documents',
  in_transit: 'departure',
  arrived: 'arrival',
  customs: 'customs',
  delivered: 'delivery',
  closed: 'closing',
  cancelled: 'closing',
};

/** "needed for customs". */
export function neededFor(stage: ShipmentStage): string {
  return `needed for ${STAGE_PURPOSE[stage]}`;
}

export const STAGE_LABELS: Record<ShipmentStage, string> = {
  quoted: 'Quoted',
  booked: 'Booked',
  documents_pending: 'Documents pending',
  in_transit: 'In transit',
  arrived: 'Arrived',
  customs: 'In customs',
  delivered: 'Delivered',
  closed: 'Closed',
  cancelled: 'Cancelled',
};

/** Stages counted as "active" (02 §2.6: not closed or cancelled). */
export const ACTIVE_STAGES: ShipmentStage[] = [
  'quoted',
  'booked',
  'documents_pending',
  'in_transit',
  'arrived',
  'customs',
  'delivered',
];

export interface JourneyInput {
  mode: Mode;
  direction: ShipmentDirection;
  stage: ShipmentStage;
  bookedAt: Date | null;
  atd: Date | null;
  etd: Date | null;
  eta: Date | null;
  ata: Date | null;
  originName: string | null;
  destinationName: string | null;
  carrierName: string | null;
  deliveryPlace: string | null;
  currentLocation: string | null;
  /** Missing requirements, to show what blocks a later step ("needs invoice"). */
  requirements: RequirementLike[];
  now: Date;
}

export interface JourneyStep {
  key: 'booked' | 'departed' | 'transit' | 'arrived' | 'customs' | 'delivered';
  label: string;
  /** Desktop caption: a date or a status ("MSC vessel, on time", "needs invoice"). */
  detail: string | null;
  /** Mobile right-hand text (shorter where the desktop caption is long). */
  shortDetail: string | null;
  state: 'done' | 'current' | 'upcoming';
  /** A later step that is blocked by a missing document. */
  blocked: boolean;
}

const STEP_OF_STAGE: Record<ShipmentStage, JourneyStep['key']> = {
  quoted: 'booked',
  booked: 'booked',
  documents_pending: 'booked',
  in_transit: 'transit',
  arrived: 'arrived',
  customs: 'customs',
  delivered: 'delivered',
  closed: 'delivered',
  cancelled: 'booked',
};

/** "invoice", "B/L", "AWB": lower case unless the short name is an abbreviation. */
function blockerWord(r: RequirementLike): string {
  const word = SHORT_DOC[r.docType] ?? r.label;
  return /^[A-Z/]+$/.test(word) ? word : word.toLowerCase();
}

/** The progress tracker: Booked · Loaded/Departed · At sea/In flight/On the road · Arrives · Customs · Delivered. */
export function journeySteps(input: JourneyInput, timeZone: string): JourneyStep[] {
  const date = (d: Date | null) => (d ? shortDate(d, timeZone) : null);
  const sea = input.mode === 'sea_fcl' || input.mode === 'sea_lcl';
  const order: JourneyStep['key'][] = ['booked', 'departed', 'transit', 'arrived', 'customs', 'delivered'];
  const departedYet = input.atd !== null;
  const currentKey = (() => {
    const fromStage = STEP_OF_STAGE[input.stage];
    // Booked with a departure recorded but stage not moved yet still reads as departed.
    return fromStage === 'booked' && departedYet ? 'departed' : fromStage;
  })();
  const currentIndex = order.indexOf(currentKey);
  const customsBlocker = missingInOrder(input.requirements, input.now).find(
    (r) => r.requiredForStage === 'customs' || r.requiredForStage === 'arrived',
  );
  const inTransitDetail = () => {
    if (input.mode === 'road') return input.currentLocation ? `at ${input.currentLocation}` : 'on the road';
    const onTime = input.eta !== null && input.eta >= input.now ? 'on time' : null;
    const vehicle = sea ? 'vessel' : 'flight';
    const who = input.carrierName ? `${input.carrierName} ${vehicle}` : null;
    return { detail: [who, onTime].filter(Boolean).join(', ') || null, short: onTime ?? who };
  };
  const transit = inTransitDetail();
  const steps: Array<Omit<JourneyStep, 'state'>> = [
    {
      key: 'booked',
      label: 'Booked',
      detail: date(input.bookedAt),
      shortDetail: date(input.bookedAt),
      blocked: false,
    },
    {
      key: 'departed',
      label: `${sea || input.mode === 'road' ? 'Loaded' : 'Departed'}, ${input.originName ?? 'origin'}`,
      detail: date(input.atd ?? input.etd),
      shortDetail: date(input.atd ?? input.etd),
      blocked: false,
    },
    {
      key: 'transit',
      label: sea ? 'At sea' : input.mode === 'air' ? 'In flight' : 'On the road',
      detail: typeof transit === 'string' ? transit : transit.detail,
      shortDetail: typeof transit === 'string' ? transit : transit.short,
      blocked: false,
    },
    {
      key: 'arrived',
      label: `Arrives ${input.destinationName ?? 'destination'}`,
      detail: date(input.ata ?? input.eta),
      shortDetail: date(input.ata ?? input.eta),
      blocked: false,
    },
    {
      key: 'customs',
      label: 'Customs cleared',
      detail: customsBlocker ? `needs ${blockerWord(customsBlocker)}` : null,
      shortDetail: customsBlocker ? `needs ${blockerWord(customsBlocker)}` : null,
      blocked: Boolean(customsBlocker),
    },
    {
      key: 'delivered',
      label: 'Delivered',
      detail: input.deliveryPlace,
      shortDetail: input.deliveryPlace,
      blocked: false,
    },
  ];
  return steps.map((step, index) => ({
    ...step,
    state: index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'upcoming',
  }));
}

export interface RequirementDocument {
  status: 'received' | 'extracting' | 'extracted' | 'needs_review' | 'failed' | 'verified';
  extracted: Record<string, unknown> | null;
  receivedAt: Date;
  fromName: string | null;
}

export interface RequirementLine {
  text: string;
  tone: ChipTone;
  state: 'checked' | 'received' | 'missing' | 'pending' | 'waived';
}

const num = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('en-US') : null);

/** Facts read from a document's extracted fields, never AI wording ("1,240 cartons, 18,900 kg"). */
function documentFacts(docType: DocType, extracted: Record<string, unknown> | null): string | null {
  if (!extracted) return null;
  if (docType === 'packing_list') {
    const packages = num(extracted.packages);
    const weight = num(extracted.grossWeightKg);
    const unit = typeof extracted.packageUnit === 'string' ? extracted.packageUnit : 'packages';
    return [packages && `${packages} ${unit}`, weight && `${weight} kg`].filter(Boolean).join(', ') || null;
  }
  if (docType === 'certificate_of_origin' && typeof extracted.originCountryName === 'string') {
    return `${extracted.originCountryName} origin`;
  }
  if ((docType === 'bill_of_lading' || docType === 'sea_waybill') && extracted.bookingMatched === true) {
    return 'matches booking';
  }
  return null;
}

/** The status line of one requirement on the shipment page. */
export function requirementLine(
  requirement: Pick<RequirementLike, 'docType' | 'status' | 'requiredForStage' | 'dueAt'>,
  document: RequirementDocument | null,
  now: Date,
  timeZone: string,
): RequirementLine {
  if (requirement.status === 'waived') return { text: 'Not needed', tone: 'muted', state: 'waived' };
  if (requirement.status === 'missing') {
    const overdue = requirement.dueAt !== null && requirement.dueAt <= now;
    return overdue
      ? { text: `Missing · ${neededFor(requirement.requiredForStage)}`, tone: 'crit', state: 'missing' }
      : { text: `Not due yet · ${neededFor(requirement.requiredForStage)}`, tone: 'muted', state: 'pending' };
  }
  const facts = documentFacts(requirement.docType, document?.extracted ?? null);
  if (requirement.status === 'verified') {
    return { text: facts ? `Checked · ${facts}` : 'Checked', tone: 'ok', state: 'checked' };
  }
  const when = document
    ? sameLocalDay(document.receivedAt, now, timeZone)
      ? `today ${clockTime(document.receivedAt, timeZone)}`
      : shortDate(document.receivedAt, timeZone)
    : null;
  const from = document?.fromName ? `Received from ${document.fromName}` : 'Received';
  return { text: [from, facts ?? when].filter(Boolean).join(' · '), tone: 'ok', state: 'received' };
}

const DOC_ORDER: DocType[] = [
  'bill_of_lading',
  'sea_waybill',
  'air_waybill',
  'road_consignment_note',
  'packing_list',
  'commercial_invoice',
  'certificate_of_origin',
  'insurance_certificate',
  'booking_confirmation',
  'shipping_instructions',
  'export_declaration',
  'permit',
  'arrival_notice',
  'delivery_order',
];

/** Sort key for a document list: transport document, cargo papers, then arrival papers. */
export function documentOrder(docType: DocType, isDraft: boolean | null = null): number {
  const index = DOC_ORDER.indexOf(docType);
  return (index === -1 ? DOC_ORDER.length : index) * 2 + (isDraft ? 0 : 1);
}

const DOC_TITLES: Partial<Record<DocType, string>> = {
  bill_of_lading: 'Bill of Lading',
  sea_waybill: 'Sea waybill',
  air_waybill: 'Air waybill',
  road_consignment_note: 'Consignment note',
  packing_list: 'Packing list',
  commercial_invoice: 'Commercial invoice',
  certificate_of_origin: 'Certificate of origin',
  insurance_certificate: 'Insurance certificate',
  booking_confirmation: 'Booking confirmation',
  shipping_instructions: 'Shipping instructions',
  export_declaration: 'Export declaration',
  permit: 'Permit',
  arrival_notice: 'Arrival notice',
  delivery_order: 'Delivery order',
};

/** A document's short title on screens ("Bill of Lading", "Draft B/L"); the template label otherwise. */
export function documentTitle(docType: DocType, isDraft: boolean | null, fallback: string): string {
  if (docType === 'bill_of_lading' && isDraft) return 'Draft B/L';
  return DOC_TITLES[docType] ?? fallback;
}

/** Gross margin on revenue in percent, one decimal (margin ÷ billed); null when nothing is billed. */
export function grossMarginPercent(billedMinor: number, costMinor: number): number | null {
  if (billedMinor <= 0) return null;
  return Math.round(((billedMinor - costMinor) / billedMinor) * 1000) / 10;
}

/**
 * The deadline a document problem must be fixed by (02 §2.7 "Fix before 30 Oct sailing"): the next of
 * departure and arrival still ahead. Within 48 hours a mismatch blocks the shipment (02 §3.2 step 8).
 */
export function documentDeadline(
  s: { mode: Mode; etd: Date | null; eta: Date | null },
  now: Date,
): { at: Date; event: 'sailing' | 'departure' | 'arrival'; blocking: boolean } | null {
  const ahead = (d: Date | null) => (d && d > now ? d : null);
  const etd = ahead(s.etd);
  const at = etd ?? ahead(s.eta);
  if (!at) return null;
  const event =
    at === etd ? (s.mode === 'sea_fcl' || s.mode === 'sea_lcl' ? 'sailing' : 'departure') : 'arrival';
  return { at, event, blocking: at.getTime() - now.getTime() <= 48 * 3_600_000 };
}
