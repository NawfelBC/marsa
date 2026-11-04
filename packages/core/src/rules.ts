import { z } from 'zod';
import { AE } from './country/ae';
import { REQUIREMENT_CONDITIONS } from './country/types';
import { type APPROVAL_KINDS, DOC_TYPES, MODES, SHIPMENT_STAGES, VAT_CATEGORIES, WEEKDAYS } from './enums';

// Tenant rules (02-features §2.2): everything that differs between clients. Stored in tenants.settings,
// validated on every save, read fresh at the start of every job. Defaults come from the AE country pack.

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time like 07:30');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-10-27');
const percent = z.number().min(0, 'must be 0 or more').max(100, 'must be 100 or less');
const minor = z.number().int('must be a whole amount in fils').min(0, 'must be 0 or more');
const positiveInt = z.number().int().min(1, 'must be at least 1');
const weekday = z.enum(WEEKDAYS);
const weekdays = z.array(weekday).min(1, 'pick at least one day');
const uuid = z.uuid();
const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'must be an IANA time zone such as Asia/Dubai');

/** Task actions counted as "tasks" (02 §2.8, §2.12). */
export const TASK_ACTIONS = [
  'message.processed',
  'document.extracted',
  'document.checked',
  'invoice.checked',
  'quote.drafted',
  'chase.drafted',
  'followup.drafted',
  'rate_request.drafted',
  'rate_reply.parsed',
  'whatsapp.answered',
  'reminder.drafted',
  'brief.sent',
  'report.composed',
  'tender.priced',
  'knowledge.answered',
  'margin.scanned',
  'checkin.drafted',
] as const;
export type TaskAction = (typeof TASK_ACTIONS)[number];

export const RequirementTemplateSchema = z.object({
  mode: z.enum(['sea', 'air', 'road']),
  direction: z.enum(['import', 'export']),
  docType: z.enum(DOC_TYPES),
  alsoAccepts: z.array(z.enum(DOC_TYPES)),
  isDraft: z.boolean().nullable(),
  requiredForStage: z.enum(SHIPMENT_STAGES),
  due: z.object({ anchor: z.enum(['booking', 'etd', 'eta', 'ata']), offsetHours: z.number().int() }),
  condition: z.enum(REQUIREMENT_CONDITIONS),
  addedAtStage: z.enum(SHIPMENT_STAGES).nullable(),
  label: z.string().min(1),
});

const limitPair = z
  .object({ staffMaxMinor: minor, managerMaxMinor: minor })
  .refine((l) => l.staffMaxMinor <= l.managerMaxMinor, {
    message: 'the staff limit cannot be above the manager limit',
    path: ['staffMaxMinor'],
  });

export const POLICY_KEYS = [
  'autoSendRoutineChases',
  'autoPostCleanInvoices',
  'concierge.autoReplyStatus',
  'concierge.instantPrices',
] as const;
export type PolicyKey = (typeof POLICY_KEYS)[number];
/**
 * Policies the crew can act on in this version (B90). Instant prices need the owner's pre-approved lanes,
 * which v1 does not have, so that toggle stays locked even after the operator allows policies.
 */
export const AVAILABLE_POLICIES: readonly PolicyKey[] = [
  'autoSendRoutineChases',
  'autoPostCleanInvoices',
  'concierge.autoReplyStatus',
];

// Strict at every level: an unknown or misspelt key is an error, so a typo can never be saved silently
// (02 §2.2: invalid values save nothing).
export const RulesSchema = z.strictObject({
  general: z
    .strictObject({
      timezone: timezone.default(AE.timezone),
      currency: z
        .string()
        .regex(/^[A-Z]{3}$/)
        .default(AE.currency),
      workingDays: weekdays.default(AE.workingDays),
      workdayStart: time.default('07:00'),
      workdayEnd: time.default('19:00'),
      publicHolidays: z.array(isoDate).default([]),
      languages: z
        .strictObject({
          ui: z.literal('en').default('en'),
          draftDefault: z.enum(['en', 'ar']).default('en'),
          replyInCustomerLanguage: z.boolean().default(true),
        })
        .prefault({}),
      signatureByUser: z.boolean().default(true),
    })
    .refine((g) => g.workdayStart < g.workdayEnd, {
      message: 'the workday must end after it starts',
      path: ['workdayEnd'],
    })
    .prefault({}),
  documents: z
    .strictObject({
      weightTolerance: z
        .strictObject({ percent: percent.default(0.5), absoluteKg: z.number().min(0).default(5) })
        .prefault({}),
      volumeTolerance: z
        .strictObject({ percent: percent.default(1), absoluteCbm: z.number().min(0).default(0.05) })
        .prefault({}),
      pieceCountExact: z.boolean().default(true),
      nameMatch: z
        .strictObject({
          matchAt: z.number().min(0).max(1).default(0.92),
          warnAt: z.number().min(0).max(1).default(0.75),
        })
        .refine((n) => n.warnAt <= n.matchAt, {
          message: 'the warning level must be at or below the match level',
          path: ['warnAt'],
        })
        .prefault({}),
      requirementTemplates: z.array(RequirementTemplateSchema).default(AE.requirementTemplates),
      chaseLeadTimeHours: z
        .strictObject({ beforeEta: positiveInt.default(72), beforeEtd: positiveInt.default(48) })
        .prefault({}),
    })
    .prefault({}),
  pricing: z
    .strictObject({
      defaultMarkupPercent: z.number().min(0, 'must be 0 or more').max(500).default(14),
      minimumMarginPercent: z.number().min(0, 'must be 0 or more').max(500).default(10),
      roundSellTo: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(50)]).default(1),
      quoteValidityDays: z.number().int().min(1).max(90).default(7),
      maxOptions: z.number().int().min(1).max(5).default(3),
      defaultOptionOrder: z.enum(['fastest_first', 'cheapest_first']).default('fastest_first'),
      airVolumetricDivisor: positiveInt.default(6000),
      roadVolumetricDivisor: positiveInt.default(3000),
      allInWording: z.boolean().default(true),
      hazardousHandling: z.literal('hand_to_person').default('hand_to_person'),
      /** Destinations a person always prices (02 §3.6 step 4), as UN/LOCODEs. */
      manualDestinations: z
        .array(z.string().regex(/^[A-Z]{5}$/, 'Use UN/LOCODEs such as SAJED'))
        .max(100)
        .default([]),
      oversize: z
        .strictObject({
          maxPieceCm: z
            .strictObject({
              l: positiveInt.default(300),
              w: positiveInt.default(200),
              h: positiveInt.default(160),
            })
            .prefault({}),
        })
        .prefault({}),
      /** Rate memory (M14): prices read from past emails, used only once a person confirms them. */
      rateMemory: z
        .strictObject({
          enabled: z.boolean().default(true),
          /** How far back a history import reads, in days. */
          backfillDays: z.number().int().min(1).max(365).default(90),
          /** An observation older than this is not used for pricing. */
          maxAgeDays: z.number().int().min(1).max(365).default(60),
        })
        .prefault({}),
    })
    .prefault({}),
  procurement: z
    .strictObject({
      partnersPerRequest: z.number().int().min(1).max(10).default(4),
      responseDeadlineBusinessHours: positiveInt.default(4),
      /** Replaced by `followUpAfterBusinessHours` (B253); still read so stored settings stay valid. */
      chaseNonRespondersAtPercent: z.number().int().min(1).max(99).default(50),
      minResponsesToProceed: positiveInt.default(3),
      /** A silent supplier is followed up this many working hours after the request (B253). */
      followUpAfterBusinessHours: z.number().int().min(1).max(72).default(4),
      /**
       * How much the Procurement Officer does on its own (B254). Only co-pilot exists: every request is
       * approved by a person. Supervised and autonomous are shown in Settings as not available yet.
       */
      supervision: z.enum(['copilot']).default('copilot'),
      /**
       * Legs the company does itself, at a fixed price (B260): its own pickup and export customs, import
       * clearance, local trucking. Empty: those legs go to suppliers. Never filled in by Marsa.
       */
      ownTariff: z
        .array(
          z.strictObject({
            leg: z.enum(['origin', 'destination_clearance', 'destination_delivery']),
            modes: z.array(z.enum(MODES)).max(4).default([]),
            label: z.string().trim().min(1).max(120),
            amountMinor: minor,
            currency: z
              .string()
              .regex(/^[A-Z]{3}$/)
              .default('AED'),
            basis: z.enum(['per_shipment', 'per_container', 'per_kg']).default('per_shipment'),
            /** As the company's accountant set it for this service. */
            vatCategory: z.enum(VAT_CATEGORIES).default('zero'),
          }),
        )
        .max(20)
        .default([]),
      /** Said in every quote priced from a supplier's offer (B255); empty says nothing. */
      surchargeClause: z
        .string()
        .trim()
        .max(300)
        // Never "cost" or "margin": the customer's reply may not say them (the draft guard).
        .default(
          'Surcharges a carrier announces after the date of this quote are added as the carrier charges them.',
        ),
    })
    .prefault({}),
  sales: z
    .strictObject({
      followUpAfterBusinessDays: positiveInt.default(2),
      secondFollowUpAfterBusinessDays: positiveInt.default(3),
      maxFollowUps: z.number().int().min(0).max(5).default(2),
      dormantCustomer: z
        .strictObject({
          minShipmentsPerMonth: z.number().min(0).default(2),
          gapMultiplier: z.number().min(1).default(2),
          minGapDays: positiveInt.default(30),
        })
        .prefault({}),
    })
    .prefault({}),
  invoices: z
    .strictObject({
      vatRatePercent: percent.default(AE.vat.standardRate * 100),
      requireSupplierTrnForUae: z.boolean().default(true),
      arithmeticToleranceMinor: minor.default(100),
      expectedCostThreshold: z
        .strictObject({ amountMinor: minor.default(10_000), percent: percent.default(2) })
        .prefault({}),
      duplicateWindowDays: positiveInt.default(60),
      invoiceBatchTime: time.default('16:00'),
      unbilledMinimumMinor: minor.default(5000),
      // The charge-code → VAT category table (02 §3.4): confirm with the client's accountant at onboarding.
      chargeCodes: z
        .array(
          z.strictObject({
            code: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/),
            name: z.string().min(1).max(120),
            vatCategory: z.enum(VAT_CATEGORIES),
            aliases: z.array(z.string().max(80)).max(30).default([]),
            rebillable: z.boolean().default(true),
          }),
        )
        .max(200)
        .default(AE.chargeCodes),
      flagDifferencesAboveMinor: minor.default(5000),
      fx: z
        .strictObject({
          base: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .default('AED'),
          rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()).default({ USD: 3.6725 }),
          updatedAt: isoDate.nullable().default(null),
        })
        .prefault({}),
    })
    .prefault({}),
  collections: z
    .strictObject({
      cadenceDaysOverdue: z
        .array(positiveInt)
        .min(1)
        .max(3)
        .refine((a) => a.every((v, i) => i === 0 || v > (a[i - 1] ?? 0)), 'steps must increase')
        .default([3, 10, 20]),
      escalateAfterFinal: z.boolean().default(true),
      channels: z
        .array(z.enum(['email', 'whatsapp']))
        .min(1)
        .default(['email']),
      attachStatement: z.boolean().default(true),
    })
    .prefault({}),
  approvals: z
    .strictObject({
      limits: z
        .strictObject({
          send_quote: limitPair.default({ staffMaxMinor: 5_000_000, managerMaxMinor: 20_000_000 }),
          post_supplier_invoice: limitPair.default({ staffMaxMinor: 2_000_000, managerMaxMinor: 10_000_000 }),
          bill_unbilled_cost: limitPair.default({ staffMaxMinor: 500_000, managerMaxMinor: 5_000_000 }),
          submit_tender: z
            .strictObject({ requiredRole: z.enum(['staff', 'manager', 'owner']) })
            .default({ requiredRole: 'manager' }),
        })
        .prefault({}),
      belowMinimumMarginRequires: z.enum(['manager', 'owner']).default('manager'),
      expiryHours: z
        .strictObject({
          send_quote: positiveInt.default(72),
          send_chase: positiveInt.default(48),
          send_followup: positiveInt.default(72),
          default: positiveInt.default(168),
        })
        .prefault({}),
      bulkApproveKinds: z
        .array(z.enum(['post_supplier_invoice', 'send_chase']))
        .default(['post_supplier_invoice']),
      policies: z
        .strictObject({
          allowPolicyApprovals: z.boolean().default(false),
          autoSendRoutineChases: z.boolean().default(false),
          autoPostCleanInvoices: z.boolean().default(false),
          'concierge.autoReplyStatus': z.boolean().default(false),
          // Not available in this version (B90): read as off whatever is stored; saving it is refused.
          'concierge.instantPrices': z
            .boolean()
            .default(false)
            .transform(() => false),
        })
        .refine((p) => p.allowPolicyApprovals || POLICY_KEYS.every((k) => !p[k]), {
          message: 'policies stay off until your operator allows policy approvals',
          path: ['allowPolicyApprovals'],
        })

        .prefault({}),
    })
    .prefault({}),
  brief: z
    .strictObject({
      enabled: z.boolean().default(true),
      time: time.default('07:30'),
      days: weekdays.default(['mon', 'tue', 'wed', 'thu', 'fri']),
      recipients: z.array(uuid).default([]),
      channel: z.enum(['whatsapp', 'email']).default('whatsapp'),
      weeklyReportLanguages: z
        .array(z.enum(['en', 'ar']))
        .min(1)
        .default(['en']),
      weeklyReportDay: weekday.default('mon'),
      /**
       * D6: the most an owner may approve from WhatsApp when no personal limit is set (owners are
       * otherwise unlimited in the app). Larger amounts are decided in Marsa.
       */
      whatsappApprovalLimitMinor: minor.default(5_000_000),
    })
    .prefault({}),
  concierge: z
    .strictObject({
      // Instant prices need the operator-locked policy, unavailable in this version (B90): read as off.
      regularRoutesInstantPrice: z
        .boolean()
        .default(false)
        .transform(() => false),
      instantPriceMaxMinor: minor.default(1_000_000),
      handoverUserIds: z.array(uuid).default([]),
      officeHoursOnlyHandover: z.boolean().default(true),
      /** Facts the WhatsApp assistant may share: office hours, address, documents needed (02 §3.9). */
      faq: z.array(z.string().max(300)).max(10).default([]),
    })
    .prefault({}),
  escalation: z
    .strictObject({
      operationsUserId: uuid.optional(),
      financeUserId: uuid.optional(),
      salesUserId: uuid.optional(),
    })
    .prefault({}),
  display: z
    .strictObject({
      showFinancialsToOperations: z.boolean().default(true),
      digits: z.enum(['latin', 'arabic_indic']).default('latin'),
      // Arabic and English in one draft needs bilingual prompts, not built in this version (B90): read as off.
      bilingualDrafts: z
        .boolean()
        .default(false)
        .transform(() => false),
    })
    .prefault({}),
  operator: z
    .strictObject({
      debugLogging: z.boolean().default(false),
      debugLoggingUntil: z.string().datetime().nullable().default(null),
      outboundKillSwitch: z.boolean().default(false),
      whatsappSupportNumber: z
        .string()
        .regex(/^\+\d{8,15}$/, 'must be an international number like +971501234567')
        .optional(),
      qualityReviewDay: weekday.default('mon'),
      /** The tenant's Marsa operator as clients see them ("Nawfel · your Marsa operator"). */
      name: z.string().trim().min(1).max(80).optional(),
    })
    .prefault({}),
  /**
   * Tracking (FEATURES-WOW §6): milestones from the emails and documents Marsa already reads. Free days
   * are never assumed: null means "unknown, ask". Rates are per day, only when an agreement states one.
   */
  tracking: z
    .strictObject({
      enabled: z.boolean().default(true),
      /** An ETA moving by more than this drafts a heads-up to the customer. */
      delayThresholdHours: positiveInt.default(24),
      /** Free-time alerts at these days left (0 = the last free day). */
      freeTimeAlertDays: z.array(z.number().int().min(0).max(14)).min(1).max(5).default([3, 1, 0]),
      defaultFreeDays: z.number().int().min(0).max(60).nullable().default(null),
      defaultDetentionFreeDays: z.number().int().min(0).max(60).nullable().default(null),
      /** Per-customer or per-carrier agreements (customer wins over carrier). */
      agreements: z
        .array(
          z.strictObject({
            organizationId: uuid,
            freeDays: z.number().int().min(0).max(60).nullable().default(null),
            detentionFreeDays: z.number().int().min(0).max(60).nullable().default(null),
            perDayRateMinor: minor.nullable().default(null),
            currency: z
              .string()
              .regex(/^[A-Z]{3}$/)
              .default('AED'),
          }),
        )
        .max(200)
        .default([]),
      /** Older data than this makes a "where is it" reply say so instead of sounding sure. */
      staleAtSeaHours: positiveInt.default(48),
      staleNearArrivalHours: positiveInt.default(12),
    })
    .prefault({}),
  baseline: z
    .strictObject({
      measuredFrom: isoDate.optional(),
      measuredTo: isoDate.optional(),
      metrics: z
        .record(z.string(), z.union([z.number(), z.literal('not_measured'), z.literal('spot_checks')]))
        .default({}),
    })
    .prefault({}),
  dataRetention: z
    .strictObject({ aiCallInputsDays: positiveInt.default(90), rawEmailDays: positiveInt.default(730) })
    .prefault({}),
});

export type Rules = z.infer<typeof RulesSchema>;
export type RulesInput = z.input<typeof RulesSchema>;

/** Settings sections only an operator may change; clients see them read-only (02 §2.2, §2.11). */
export const OPERATOR_ONLY_PATHS = [
  'operator',
  'approvals.policies',
  'invoices.fx',
  'baseline',
  'dataRetention',
] as const;

export const DEFAULT_RULES: Rules = RulesSchema.parse({});

export interface FieldError {
  path: string;
  message: string;
}

export type ParseRulesResult = { ok: true; rules: Rules } | { ok: false; errors: FieldError[] };

/** Validates stored or submitted settings; returns field-level messages for the settings forms. */
/**
 * Settings that no longer exist, dropped from what was stored before they were removed: `timeSaved`, the
 * minutes-per-task table behind "hours saved", retired with every staff-time estimate (FEATURES-WOW §4).
 */
const RETIRED_KEYS = ['timeSaved'] as const;

export function parseRules(input: unknown): ParseRulesResult {
  const stored =
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.fromEntries(
          Object.entries(input).filter(([k]) => !(RETIRED_KEYS as readonly string[]).includes(k)),
        )
      : input;
  const result = RulesSchema.safeParse(stored ?? {});
  if (result.success) return { ok: true, rules: result.data };
  return {
    ok: false,
    errors: result.error.issues.flatMap((issue) =>
      // One error per unknown key, at the key's own path, so a form can point at the misspelt field.
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((key) => ({
            path: [...issue.path, key].join('.'),
            message: 'is not a setting Marsa knows',
          }))
        : [{ path: issue.path.join('.'), message: issue.message }],
    ),
  };
}

export interface SettingsChange {
  path: string;
  before: unknown;
  after: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Leaf-level differences between two settings objects (arrays compare as a whole). */
export function diffSettings(before: unknown, after: unknown, prefix = ''): SettingsChange[] {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return keys.flatMap((key) => diffSettings(before[key], after[key], prefix ? `${prefix}.${key}` : key));
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ path: prefix, before, after }];
}

/** Whether a changed path touches an operator-only section. */
export function isOperatorOnlyPath(path: string): boolean {
  return OPERATOR_ONLY_PATHS.some((p) => path === p || path.startsWith(`${p}.`));
}

/** Approval kinds that have an amount-based limit table. */
export const LIMITED_APPROVAL_KINDS = [
  'send_quote',
  'post_supplier_invoice',
  'bill_unbilled_cost',
] as const satisfies readonly (typeof APPROVAL_KINDS)[number][];

/**
 * Whether a policy approves this kind of draft by itself (02 §2.5.3): only when the operator has allowed
 * policy approvals and the tenant has switched this one on. The crew still decides whether a draft is the
 * routine case the policy covers.
 */
export function policyOn(rules: Rules, policy: PolicyKey): boolean {
  const p = rules.approvals.policies;
  return p.allowPolicyApprovals && p[policy] && AVAILABLE_POLICIES.includes(policy);
}

/** Debug logs for this tenant (07 §2.2): switched on by the operator until a time at most a day ahead. */
export function debugLoggingActive(rules: Rules, now: Date): boolean {
  const { debugLogging, debugLoggingUntil } = rules.operator;
  if (!debugLogging || !debugLoggingUntil) return false;
  const until = new Date(debugLoggingUntil).getTime();
  return now.getTime() < until && until - now.getTime() <= 24 * 3_600_000;
}

/**
 * Settings this version cannot honour (B90): stored values are read as off, so a company that has them
 * stays readable, and a change switching one on is refused with this message.
 */
export const UNAVAILABLE_SETTINGS: Record<string, string> = {
  'display.bilingualDrafts': 'Bilingual drafts are not available in this version',
  'concierge.regularRoutesInstantPrice': 'Instant prices are not available in this version',
  'approvals.policies.concierge.instantPrices': 'Instant prices are not available in this version',
};

/** The unavailable settings a change switches on. */
export function unavailableSettingsIn(patch: unknown): Array<{ path: string; message: string }> {
  const at = (path: string) => {
    const [section, ...rest] = path.split('.');
    let node: unknown =
      patch && typeof patch === 'object' ? (patch as Record<string, unknown>)[section!] : undefined;
    // "approvals.policies.concierge.instantPrices": the policy key itself has a dot.
    const keys = section === 'approvals' ? [rest[0]!, rest.slice(1).join('.')] : rest;
    for (const k of keys)
      node = node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined;
    return node;
  };
  return Object.entries(UNAVAILABLE_SETTINGS)
    .filter(([path]) => at(path) === true)
    .map(([path, message]) => ({ path, message }));
}
