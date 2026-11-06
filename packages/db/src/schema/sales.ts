import {
  CHARGE_BASES,
  MARGIN_SCOPES,
  MARKUP_TYPES,
  MODES,
  QUOTE_SOURCE_CHANNELS,
  QUOTE_STATUSES,
  RATE_RECIPIENT_STATUSES,
  RATE_RESPONSE_SOURCES,
  RATE_REQUEST_STATUSES,
  RATE_SHEET_STATUSES,
  RATE_UNITS,
  SHIPMENT_DIRECTIONS,
  TENDER_LANE_SOURCES,
  TENDER_STATUSES,
  VAT_CATEGORIES,
  type ChargeBasis,
  type MarginScope,
  type MarkupType,
  type Mode,
  type QuoteSourceChannel,
  type QuoteStatus,
  type RateRecipientStatus,
  type RateResponseSource,
  type RateRequestStatus,
  type RateSheetStatus,
  type RateUnit,
  type ShipmentDirection,
  type TenderLaneSource,
  type TenderStatus,
  type VatCategory,
} from '@marsa/core/enums';
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createdAt, enumCheck, id, measure, money, ts, updatedAt } from './columns';
import { files, messages } from './communication';
import { contacts, organizations } from './parties';
import { shipments } from './shipments';
import { tenants, users } from './tenancy';

export const rateMappingTemplates = pgTable('rate_mapping_templates', {
  id: id(),
  tenantId: uuid()
    .notNull()
    .references(() => tenants.id),
  name: text().notNull(),
  carrierId: uuid().references(() => organizations.id),
  headerSignature: text(),
  mapping: jsonb().$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
});

export const rateSheets = pgTable(
  'rate_sheets',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    carrierId: uuid().references(() => organizations.id),
    name: text().notNull(),
    mode: text().$type<Mode>().notNull(),
    direction: text().$type<ShipmentDirection>(),
    currency: text().notNull(),
    validFrom: date({ mode: 'string' }),
    validTo: date({ mode: 'string' }),
    fileId: uuid().references(() => files.id),
    mappingTemplateId: uuid().references(() => rateMappingTemplates.id),
    status: text().$type<RateSheetStatus>().notNull().default('importing'),
    rowCount: integer().notNull().default(0),
    routeCount: integer().notNull().default(0),
    importErrors: jsonb().$type<Array<{ row: number; message: string }>>().notNull().default([]),
    uploadedBy: uuid().references(() => users.id),
    /** A sheet Marsa keeps itself ("rate_memory:sea_fcl", M14): one per tenant and key. */
    systemKey: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('rate_sheets_tenant_idx').on(t.tenantId, t.status),
    uniqueIndex('rate_sheets_system_key_uq')
      .on(t.tenantId, t.systemKey)
      .where(sql`${t.systemKey} is not null`),
    enumCheck('rate_sheets_mode_check', t.mode, MODES),
    enumCheck('rate_sheets_direction_check', t.direction, SHIPMENT_DIRECTIONS),
    enumCheck('rate_sheets_status_check', t.status, RATE_SHEET_STATUSES),
  ],
);

export interface RateBreak {
  /** Break threshold in the rate unit (kg for air): 0 = normal/–45, 45, 100, 300, 500, 1000. */
  minQty: number;
  priceMinor: number;
}
export interface RateSurcharge {
  code: string;
  name: string;
  basis: 'per_kg' | 'per_container' | 'per_shipment' | 'percent_of_freight' | 'per_cbm' | 'per_wm';
  amountMinor: number;
  /** For percent_of_freight: the percentage (e.g. 12.5). */
  percent?: number;
  currency: string;
}

export const rates = pgTable(
  'rates',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    rateSheetId: uuid()
      .notNull()
      .references(() => rateSheets.id),
    mode: text().$type<Mode>().notNull(),
    originCode: text().notNull(),
    destinationCode: text().notNull(),
    viaCode: text(),
    carrierId: uuid().references(() => organizations.id),
    service: text().notNull().default('direct'),
    routing: text(),
    transitDays: integer(),
    unit: text().$type<RateUnit>().notNull(),
    breaks: jsonb().$type<RateBreak[]>().notNull(),
    minChargeMinor: money(),
    currency: text().notNull(),
    surcharges: jsonb().$type<RateSurcharge[]>().notNull().default([]),
    validFrom: date({ mode: 'string' }).notNull(),
    validTo: date({ mode: 'string' }).notNull(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index('rates_lane_idx').on(t.tenantId, t.mode, t.originCode, t.destinationCode),
    index('rates_sheet_idx').on(t.tenantId, t.rateSheetId),
    enumCheck('rates_mode_check', t.mode, MODES),
    enumCheck('rates_unit_check', t.unit, RATE_UNITS),
  ],
);

export const localCharges = pgTable(
  'local_charges',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    locationCode: text().notNull(),
    mode: text().$type<Mode>().notNull(),
    direction: text().$type<ShipmentDirection>().notNull(),
    code: text().notNull(),
    name: text().notNull(),
    basis: text().$type<ChargeBasis>().notNull(),
    amountMinor: money().notNull(),
    minChargeMinor: money(),
    /** For per-container charges that differ by size, e.g. { "20": 65000, "40": 95000 }. */
    amountByContainer: jsonb().$type<Record<string, number>>(),
    currency: text().notNull(),
    vatCategory: text().$type<VatCategory>().notNull(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    index('local_charges_lookup_idx').on(t.tenantId, t.locationCode, t.mode, t.direction),
    enumCheck('local_charges_mode_check', t.mode, MODES),
    enumCheck('local_charges_direction_check', t.direction, SHIPMENT_DIRECTIONS),
    enumCheck('local_charges_basis_check', t.basis, CHARGE_BASES),
    enumCheck('local_charges_vat_check', t.vatCategory, VAT_CATEGORIES),
  ],
);

export const marginRules = pgTable(
  'margin_rules',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    scope: text().$type<MarginScope>().notNull(),
    mode: text().$type<Mode>(),
    customerId: uuid().references(() => organizations.id),
    originCode: text(),
    destinationCode: text(),
    markupType: text().$type<MarkupType>().notNull().default('percent'),
    /** Percent (e.g. 14) for `percent`; minor units for `fixed`. */
    markupValue: numeric({ precision: 12, scale: 4, mode: 'number' }).notNull(),
    minMarginMinor: money(),
    floorPercent: numeric({ precision: 6, scale: 2, mode: 'number' }),
    priority: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index('margin_rules_tenant_idx').on(t.tenantId, t.scope),
    enumCheck('margin_rules_scope_check', t.scope, MARGIN_SCOPES),
    enumCheck('margin_rules_mode_check', t.mode, MODES),
    enumCheck('margin_rules_markup_check', t.markupType, MARKUP_TYPES),
  ],
);

export const quotes = pgTable(
  'quotes',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    number: text().notNull(),
    customerId: uuid().references(() => organizations.id),
    contactId: uuid().references(() => contacts.id),
    requestMessageId: uuid().references(() => messages.id),
    mode: text().$type<Mode>(),
    direction: text().$type<ShipmentDirection>(),
    originCode: text(),
    originName: text(),
    destinationCode: text(),
    destinationName: text(),
    cargo: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    extractedEvidence: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    chargeableWeightKg: measure(),
    options: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    selectedOptionIndex: integer(),
    status: text().$type<QuoteStatus>().notNull().default('extracting'),
    currency: text().notNull().default('AED'),
    validUntil: date({ mode: 'string' }),
    sentAt: ts(),
    requestReceivedAt: ts(),
    firstReplySeconds: integer(),
    outcomeReason: text(),
    outcomeAt: ts(),
    shipmentId: uuid().references((): AnyPgColumn => shipments.id),
    followupCount: integer().notNull().default(0),
    lastFollowupAt: ts(),
    /** "We'll come back to you next week": no follow-up before this instant (02 §3.8). */
    followupSnoozedUntil: ts(),
    /**
     * An outcome the Sales Coordinator read in the customer's reply but was not sure enough to record
     * (below 0.85): shown on the quote for a person to confirm.
     */
    suggestedOutcome: jsonb().$type<{
      outcome: 'won' | 'lost';
      optionIndex: number | null;
      reason: string | null;
      quote: string | null;
      messageId: string;
      at: string;
    }>(),
    parentQuoteId: uuid().references((): AnyPgColumn => quotes.id),
    sourceChannel: text().$type<QuoteSourceChannel>().notNull().default('email'),
    handedToPersonReason: text(),
    /** A supplier's late reply cheaper than the offer this quote was priced from (B256). */
    betterRateResponseId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('quotes_number_uq').on(t.tenantId, t.number),
    index('quotes_status_idx').on(t.tenantId, t.status, t.createdAt),
    index('quotes_customer_idx').on(t.tenantId, t.customerId),
    index('quotes_number_trgm').using('gin', sql`${t.number} gin_trgm_ops`),
    enumCheck('quotes_mode_check', t.mode, MODES),
    enumCheck('quotes_direction_check', t.direction, SHIPMENT_DIRECTIONS),
    enumCheck('quotes_status_check', t.status, QUOTE_STATUSES),
    enumCheck('quotes_source_check', t.sourceChannel, QUOTE_SOURCE_CHANNELS),
  ],
);

export const rateRequests = pgTable(
  'rate_requests',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    ref: text().notNull(),
    quoteId: uuid().references(() => quotes.id),
    lane: jsonb().$type<Record<string, unknown>>().notNull(),
    cargo: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text().$type<RateRequestStatus>().notNull().default('drafted'),
    deadlineAt: ts(),
    /** The offer a person picked to quote from (B252); null while the recommendation stands. */
    chosenResponseId: uuid(),
    /**
     * Code's recommendation over the offers so far (B252): the main (or all-in) leg's `responseId` and
     * `reason`, and per leg with the combined total (B260).
     */
    recommendation: jsonb().$type<{
      responseId: string | null;
      reason: string | null;
      legs?: Record<string, { responseId: string | null; reason: string | null; allInMinor: number | null }>;
      totalMinor?: number | null;
      missing?: string[];
    }>(),
    /** The leg plan (B260, `LegPlan`): which legs, each priced by suppliers or the company's own tariff. */
    legs: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('rate_requests_ref_uq').on(t.tenantId, t.ref),
    // One open request per quote: two runs at once (a click while pricing asks) cannot both send a batch.
    uniqueIndex('rate_requests_open_quote_uq')
      .on(t.tenantId, t.quoteId)
      .where(sql`${t.status} <> 'closed' and ${t.quoteId} is not null`),
    enumCheck('rate_requests_status_check', t.status, RATE_REQUEST_STATUSES),
  ],
);

export const rateRequestRecipients = pgTable(
  'rate_request_recipients',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    rateRequestId: uuid()
      .notNull()
      .references(() => rateRequests.id),
    partnerId: uuid()
      .notNull()
      .references(() => organizations.id),
    messageId: uuid().references(() => messages.id),
    status: text().$type<RateRecipientStatus>().notNull().default('pending'),
    chasedAt: ts(),
    /** Why the Procurement Officer picked them ("Quoted Jebel Ali → Rotterdam sea 4 times …", B251). */
    reason: text(),
    /** The leg they are asked to price (B260): main, origin, destination_clearance, destination_delivery, bundle. */
    leg: text().notNull().default('main'),
    repliedAt: ts(),
    /** Still silent after the follow-up: a person was told (B253). */
    flaggedAt: ts(),
    /** The contact the request goes to (B271), the first when several are asked; null before 0039. */
    contactId: uuid().references(() => contacts.id),
    /** `ContactRouting`: the contacts picked for this leg, each with its reason, or the fallback flag. */
    routing: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [
    uniqueIndex('rate_request_recipients_uq').on(t.tenantId, t.rateRequestId, t.partnerId),
    enumCheck('rate_request_recipients_status_check', t.status, RATE_RECIPIENT_STATUSES),
  ],
);

export const rateResponses = pgTable(
  'rate_responses',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    rateRequestId: uuid()
      .notNull()
      .references(() => rateRequests.id),
    partnerId: uuid()
      .notNull()
      .references(() => organizations.id),
    messageId: uuid().references(() => messages.id),
    priceLines: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    totalMinor: money(),
    currency: text(),
    validUntil: date({ mode: 'string' }),
    transitDays: integer(),
    conditions: text(),
    confidence: real(),
    isBest: boolean().notNull().default(false),
    /** The normalised offer with the supplier's words for every amount (`Offer`, B252). */
    offer: jsonb().$type<Record<string, unknown>>(),
    /** How it reached us: an email, text pasted from WhatsApp, a screenshot, or a demo's simulated reply. */
    source: text().$type<RateResponseSource>().notNull().default('email'),
    /** All-in in the company currency, when code could total it, and the flags code raised. */
    allInMinor: money(),
    flags: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    /** Arrived after the quote was priced (B256): kept in rate memory, compared with the quote. */
    late: boolean().notNull().default(false),
    /** The leg it prices, as its supplier was asked (B260). */
    leg: text().notNull().default('main'),
    /** The supplier's contact who sent it, when their address is on file (B271). */
    contactId: uuid().references(() => contacts.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('rate_responses_request_idx').on(t.tenantId, t.rateRequestId),
    enumCheck('rate_responses_source_check', t.source, RATE_RESPONSE_SOURCES),
  ],
);

export const tenders = pgTable(
  'tenders',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    customerId: uuid().references(() => organizations.id),
    name: text().notNull(),
    fileId: uuid()
      .notNull()
      .references(() => files.id),
    outputFileId: uuid().references(() => files.id),
    status: text().$type<TenderStatus>().notNull().default('uploaded'),
    /** `{ sheets, suggestions, confirmed }`: what the AI suggested per sheet and what a person confirmed. */
    sheetMapping: jsonb().$type<Record<string, unknown>>(),
    /** The tender's margin strategy (02 §3.12 step 4): its own markup and a volume discount, or the rules. */
    strategy: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /** The currency prices are written in (the price column's, else the tenant's). */
    currency: text(),
    /** Why parsing or pricing stopped, in words a person can act on. */
    error: text(),
    laneCount: integer().notNull().default(0),
    pricedCount: integer().notNull().default(0),
    gapCount: integer().notNull().default(0),
    deadlineAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('tenders_tenant_idx').on(t.tenantId, t.status),
    enumCheck('tenders_status_check', t.status, TENDER_STATUSES),
  ],
);

export const tenderLanes = pgTable(
  'tender_lanes',
  {
    id: id(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    tenderId: uuid()
      .notNull()
      .references(() => tenders.id),
    /** The sheet the lane is on: a tender may have one sheet per mode. */
    sheet: text().notNull().default(''),
    rowIndex: integer().notNull(),
    originText: text().notNull(),
    destinationText: text().notNull(),
    originCode: text(),
    destinationCode: text(),
    mode: text().$type<Mode>(),
    equipment: text(),
    volume: numeric({ precision: 14, scale: 3, mode: 'number' }),
    volumeUnit: text(),
    sellPriceMinor: money(),
    costPriceMinor: money(),
    currency: text(),
    source: text().$type<TenderLaneSource>(),
    rateId: uuid().references(() => rates.id),
    gapReason: text(),
    edited: boolean().notNull().default(false),
    notes: text(),
    /** One price per price column (weight bands, sizes): `[{ column, band, sellMinor, costMinor }]`. */
    prices: jsonb().$type<Array<Record<string, unknown>>>().notNull().default([]),
    carrier: text(),
    transitDays: integer(),
    rateValidTo: date({ mode: 'string' }),
    /** A lane asked again: the row it repeats, priced once and filled in both (02 §3.12 edge case). */
    duplicateOfRow: integer(),
  },
  (t) => [
    uniqueIndex('tender_lanes_row_uq').on(t.tenantId, t.tenderId, t.sheet, t.rowIndex),
    enumCheck('tender_lanes_mode_check', t.mode, MODES),
    enumCheck('tender_lanes_source_check', t.source, TENDER_LANE_SOURCES),
  ],
);
