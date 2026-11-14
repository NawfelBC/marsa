import { z } from 'zod';
import { APPROVAL_PRIORITIES, MODES, RATE_UNITS, type ApprovalKind, type ApprovalPriority } from './enums';
import type { Rules } from './rules';

// What each approval kind carries (05 approvals.payload, 02 §2.5.2): one zod schema per kind, the
// messages it sends when approved, its natural idempotency key, its priority and expiry. Edits are
// validated with the same schema before they are approved (02 §2.5.3). Numbers that matter (prices,
// totals) live in their own records (quotes, invoices), never in an editable draft.

const uuid = z.uuid();

/** One rate row of an emailed sheet (B281): the shape the rate-sheet import stores, read by code. */
const EmailedRate = z.strictObject({
  originCode: z.string().regex(/^[A-Z]{5}$/),
  destinationCode: z.string().regex(/^[A-Z]{5}$/),
  viaCode: z
    .string()
    .regex(/^[A-Z]{5}$/)
    .nullable(),
  carrierName: z.string().max(200).nullable(),
  service: z.string().max(60),
  routing: z.string().max(200).nullable(),
  transitDays: z.number().int().min(0).max(365).nullable(),
  unit: z.enum(RATE_UNITS),
  breaks: z
    .array(z.strictObject({ minQty: z.number().min(0), priceMinor: z.number().int().positive() }))
    .min(1)
    .max(20),
  minChargeMinor: z.number().int().min(0).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  surcharges: z
    .array(
      z.strictObject({
        code: z.string().max(40),
        name: z.string().max(120),
        basis: z.enum(['per_kg', 'per_cbm', 'per_wm', 'per_container', 'per_shipment', 'percent_of_freight']),
        amountMinor: z.number().int(),
        percent: z.number().optional(),
        currency: z.string().regex(/^[A-Z]{3}$/),
      }),
    )
    .max(30),
  validFrom: z.iso.date(),
  validTo: z.iso.date(),
});

export const Recipient = z.strictObject({
  email: z.email(),
  name: z.string().trim().max(200).nullable().default(null),
  contactId: uuid.nullable().default(null),
});
export type Recipient = z.infer<typeof Recipient>;

export const Attachment = z.strictObject({ fileId: uuid, filename: z.string().min(1).max(255) });

const body = z.string().trim().min(1, 'The message is empty').max(20_000);

export const EmailDraft = z.strictObject({
  channel: z.literal('email'),
  /** The tenant mailbox it sends from (quotes@, ops@). */
  fromMailboxId: uuid.nullable().default(null),
  to: z.array(Recipient).min(1, 'Add a recipient').max(20),
  cc: z.array(Recipient).max(20).default([]),
  subject: z.string().trim().min(1, 'Add a subject').max(300),
  body,
  language: z.enum(['en', 'ar']).default('en'),
  /** Replying in a thread keeps the conversation together (Graph reply). */
  inReplyToMessageId: uuid.nullable().default(null),
  attachments: z.array(Attachment).max(20).default([]),
});
export type EmailDraft = z.infer<typeof EmailDraft>;

export const WhatsAppDraft = z.strictObject({
  channel: z.literal('whatsapp'),
  /** E.164, e.g. +971501234567. */
  to: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Not a phone number in international format'),
  contactId: uuid.nullable().default(null),
  body: body.max(4096),
  language: z.enum(['en', 'ar']).default('en'),
  /** Copies of the customer's own documents (02 §3.9 step 3), each sent as a WhatsApp document. */
  attachments: z.array(Attachment).max(3).default([]),
});
export type WhatsAppDraft = z.infer<typeof WhatsAppDraft>;

export const MessageDraft = z.discriminatedUnion('channel', [EmailDraft, WhatsAppDraft]);
export type MessageDraft = z.infer<typeof MessageDraft>;

export const PAYLOAD_SCHEMAS = {
  send_email: z.strictObject({ message: MessageDraft }),
  send_whatsapp: z.strictObject({ message: WhatsAppDraft }),
  send_quote: z.strictObject({
    quoteId: uuid,
    /** Highlighted option (the quote's own options hold the prices). */
    recommendedOptionId: z.string().nullable().default(null),
    belowMarginFloor: z.boolean().default(false),
    message: MessageDraft,
    /** M14: priced from rate memory; approving needs "I confirm this rate" and confirms the observation. */
    rateMemory: z.strictObject({ observationId: uuid }).optional(),
  }),
  send_chase: z.strictObject({
    requirementId: uuid,
    /** One chase asks a contact for several documents, across shipments (02 §3.3 step 2). */
    alsoRequirementIds: z.array(uuid).max(20).default([]),
    message: MessageDraft,
  }),
  /** A quote's follow-up, or a check-in with a quiet customer (no quote, 09 §1.4). */
  send_followup: z.strictObject({ quoteId: uuid.nullable().default(null), message: MessageDraft }),
  send_payment_reminder: z.strictObject({
    customerId: uuid,
    invoiceIds: z.array(uuid).min(1),
    cadenceStep: z.number().int().min(1).max(10),
    message: MessageDraft,
  }),
  send_rate_requests: z.strictObject({
    rateRequestId: uuid,
    requests: z
      .array(z.strictObject({ partnerOrganizationId: uuid, message: MessageDraft }))
      .min(1, 'Choose at least one partner'),
  }),
  post_supplier_invoice: z.strictObject({
    /** One invoice, or the day's batch of clean invoices (D8); users may remove invoices before approving. */
    invoiceIds: z.array(uuid).min(1, 'The batch is empty'),
    /**
     * "Post corrected total" (02 §2.8): post with the total code computed instead of the printed one,
     * with the person's note. The executor accepts only the arithmetic check's correct total.
     */
    corrections: z
      .array(
        z.strictObject({
          invoiceId: uuid,
          totalMinor: z.number().int(),
          note: z.string().trim().min(3).max(500),
        }),
      )
      .max(50)
      .default([]),
  }),
  resolve_mismatch: z.strictObject({
    /** The document to correct, when it is stored (the cross-check names the shipment). */
    documentId: uuid.nullable(),
    checkIds: z.array(uuid).min(1),
    resolution: z.enum(['request_correction', 'accept_as_is']),
    message: MessageDraft.nullable().default(null),
  }),
  /** A real cost never billed (02 §3.10 step 4): billed on as a line; the amount stays as found. */
  bill_unbilled_cost: z.strictObject({
    shipmentId: uuid,
    customerId: uuid.nullable(),
    /** The customer's open invoice for the shipment, when there is one. */
    customerInvoiceId: uuid.nullable(),
    chargeCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/),
    description: z.string().trim().min(1).max(200),
    amountMinor: z.number().int().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    /** The supplier invoices that carry the cost. */
    costIds: z.array(uuid).min(1),
  }),
  submit_tender: z.strictObject({ tenderId: uuid, fileId: uuid, message: MessageDraft }),
  link_message: z.strictObject({
    messageId: uuid,
    candidateShipmentIds: z.array(uuid).max(10),
    chosenShipmentId: uuid.nullable().default(null),
  }),
  /** A rate sheet that arrived by email (B281): imported as these code-read rows once approved. */
  import_rate_sheet: z.strictObject({
    messageId: uuid,
    fileId: uuid,
    filename: z.string().min(1).max(255),
    sheets: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(120),
          mode: z.enum(MODES),
          currency: z.string().regex(/^[A-Z]{3}$/),
          validFrom: z.iso.date(),
          validTo: z.iso.date(),
          lanes: z.number().int().min(1),
          /** Rows with no end date in the sheet run for the default period (B282). */
          validToDefaulted: z.boolean().default(false),
          rates: z.array(EmailedRate).min(1).max(500),
        }),
      )
      .min(1)
      .max(4),
  }),
} as const satisfies Record<ApprovalKind, z.ZodType>;

export type ApprovalPayload<K extends ApprovalKind> = z.output<(typeof PAYLOAD_SCHEMAS)[K]>;

export type PayloadResult<K extends ApprovalKind> =
  { ok: true; payload: ApprovalPayload<K> } | { ok: false; errors: Array<{ path: string; message: string }> };

export function parsePayload<K extends ApprovalKind>(kind: K, payload: unknown): PayloadResult<K> {
  const parsed = PAYLOAD_SCHEMAS[kind].safeParse(payload);
  if (parsed.success) return { ok: true, payload: parsed.data as ApprovalPayload<K> };
  return {
    ok: false,
    errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  };
}

type Issue = { path: string; message: string };

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
const AMOUNT = /\b([A-Z]{3})\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s?([A-Z]{3})\b/g;

/** The money amounts a text states ("AED 5,816", "4,900 USD"), as "AED 5816": one per currency and value. */
function amountsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(AMOUNT)) {
    const currency = m[1] ?? m[4]!;
    if (!CURRENCIES.has(currency)) continue;
    const value = Number((m[2] ?? m[3]!).replace(/,/g, ''));
    if (Number.isFinite(value)) out.add(`${currency} ${value}`);
  }
  return out;
}

/**
 * A quote's prices are code's (D3): an edited reply may drop an amount, never state one the draft did
 * not. Repricing goes through the quote ("Can you do better?", Re-price), so the quote, its margin check
 * and the approver's limit always describe what the customer reads.
 */
function newAmounts(storedBody: string, editedBody: string): string[] {
  const drafted = amountsIn(storedBody);
  return [...amountsIn(editedBody)].filter((a) => !drafted.has(a));
}

/**
 * A message as edited: recipients, subject, body and language come from the edit; the channel, the
 * sending mailbox, the thread and the contact stay as drafted, and attachments may only be removed.
 */
function mergeMessage(stored: MessageDraft | null, edited: MessageDraft, path: string, issues: Issue[]) {
  if (!stored)
    return {
      ...edited,
      ...(edited.channel === 'email'
        ? { attachments: [], fromMailboxId: null, inReplyToMessageId: null }
        : { attachments: [], contactId: null }),
    };
  if (stored.channel !== edited.channel) {
    issues.push({ path: `${path}.channel`, message: 'The channel cannot be changed' });
    return stored;
  }
  const allowed = new Set(stored.attachments.map((a) => a.fileId));
  if (edited.attachments.some((a) => !allowed.has(a.fileId))) {
    issues.push({ path: `${path}.attachments`, message: 'Attachments can only be removed' });
  }
  const kept = stored.attachments.filter((a) => edited.attachments.some((e) => e.fileId === a.fileId));
  if (stored.channel === 'email' && edited.channel === 'email') {
    return {
      ...stored,
      to: edited.to,
      cc: edited.cc,
      subject: edited.subject,
      body: edited.body,
      language: edited.language,
      attachments: kept,
    };
  }
  // A customer's own documents go only to the number that asked for them.
  if (stored.channel === 'whatsapp' && stored.attachments.length > 0 && edited.to !== stored.to)
    issues.push({ path: `${path}.to`, message: 'A message with documents goes to the customer who asked' });
  const to = stored.channel === 'whatsapp' && stored.attachments.length > 0 ? stored.to : edited.to;
  return { ...stored, to, body: edited.body, language: edited.language, attachments: kept };
}

function subsetOf(stored: string[], edited: string[], path: string, what: string, issues: Issue[]) {
  if (edited.some((id) => !stored.includes(id)))
    issues.push({ path, message: `${what} can only be removed` });
  return stored.filter((id) => edited.includes(id));
}

/**
 * An edited payload made safe to approve (02 §2.5.3): only what a person may change is taken from the
 * edit (message text and recipients, removing partners, invoices or costs, the chosen shipment among the
 * candidates). Every id, flag and amount-bearing field stays as drafted, so an edit can never lift a
 * check (the margin floor) or widen what gets sent or posted.
 */
export function mergeEdit<K extends ApprovalKind>(
  kind: K,
  stored: unknown,
  edited: unknown,
): PayloadResult<K> {
  const base = parsePayload(kind, stored);
  if (!base.ok) return base;
  const next = parsePayload(kind, edited);
  if (!next.ok) return next;
  const s = base.payload as Record<string, unknown>;
  const e = next.payload as Record<string, unknown>;
  const issues: Issue[] = [];
  const merged: Record<string, unknown> = { ...s };
  switch (kind) {
    case 'send_rate_requests': {
      const storedRequests = s.requests as Array<{ partnerOrganizationId: string; message: MessageDraft }>;
      const editedRequests = e.requests as typeof storedRequests;
      subsetOf(
        storedRequests.map((r) => r.partnerOrganizationId),
        editedRequests.map((r) => r.partnerOrganizationId),
        'requests',
        'Partners',
        issues,
      );
      merged.requests = storedRequests.flatMap((r, i) => {
        const match = editedRequests.find((x) => x.partnerOrganizationId === r.partnerOrganizationId);
        return match
          ? [{ ...r, message: mergeMessage(r.message, match.message, `requests.${i}.message`, issues) }]
          : [];
      });
      break;
    }
    case 'post_supplier_invoice':
      merged.invoiceIds = subsetOf(
        s.invoiceIds as string[],
        e.invoiceIds as string[],
        'invoiceIds',
        'Invoices',
        issues,
      );
      // A corrected total only for invoices still in the approval (the executor checks the amount).
      merged.corrections = (
        Array.isArray(e.corrections) ? (e.corrections as Array<{ invoiceId: string }>) : []
      ).filter((c) => (merged.invoiceIds as string[]).includes(c.invoiceId));
      break;
    case 'bill_unbilled_cost':
      merged.costIds = subsetOf(s.costIds as string[], e.costIds as string[], 'costIds', 'Costs', issues);
      break;
    case 'link_message': {
      const chosen = e.chosenShipmentId as string | null;
      if (chosen && !(s.candidateShipmentIds as string[]).includes(chosen)) {
        issues.push({ path: 'chosenShipmentId', message: 'Pick one of the suggested shipments' });
      }
      merged.chosenShipmentId = chosen;
      break;
    }
    case 'resolve_mismatch':
      merged.resolution = e.resolution;
      merged.message = e.message
        ? mergeMessage(s.message as MessageDraft | null, e.message as MessageDraft, 'message', issues)
        : null;
      break;
    default:
      if (kind === 'send_quote' && s.message && e.message) {
        const added = newAmounts((s.message as MessageDraft).body, (e.message as MessageDraft).body);
        if (added.length > 0)
          issues.push({
            path: 'message.body',
            message: `${added.join(', ')} is not on the quote. Prices change on the quote (re-price it), not in the text`,
          });
      }
      if ('message' in s && e.message) {
        merged.message = mergeMessage(
          s.message as MessageDraft,
          e.message as MessageDraft,
          'message',
          issues,
        );
      }
  }
  if (issues.length > 0) return { ok: false, errors: issues };
  return parsePayload(kind, merged);
}

/**
 * The messages an approved approval sends, in order (the executor sends exactly these). Kinds that post
 * or link instead of sending return none.
 */
export function outboundMessages(kind: ApprovalKind, payload: unknown): MessageDraft[] {
  const parsed = parsePayload(kind, payload);
  if (!parsed.ok) return [];
  const p = parsed.payload as Record<string, unknown>;
  if (kind === 'send_rate_requests') {
    return (p.requests as Array<{ message: MessageDraft }>).map((r) => r.message);
  }
  const message = p.message as MessageDraft | null | undefined;
  return message ? [message] : [];
}

/** Kinds whose effect leaves the building (D4): only the executor performs them. */
export const EXTERNAL_KINDS: readonly ApprovalKind[] = [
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
];

export interface PriorityContext {
  /** A document blocks a shipment whose ETA/ETD is within 48 hours. */
  blockingDocumentWithin48h?: boolean;
  /** Business minutes since the quote request arrived. */
  quoteRequestAgeBusinessMinutes?: number;
  /** A failed cross-check or an invoice VAT/TRN problem. */
  mismatchOrVatIssue?: boolean;
  /** Check-ins and nice-to-haves. */
  checkIn?: boolean;
}

/** Priority rules (02 §2.5.1): urgent, high, normal, low. */
export function priorityFor(kind: ApprovalKind, ctx: PriorityContext = {}): ApprovalPriority {
  if (ctx.blockingDocumentWithin48h) return 'urgent';
  if (kind === 'send_quote' && (ctx.quoteRequestAgeBusinessMinutes ?? 0) > 120) return 'urgent';
  if (ctx.mismatchOrVatIssue || kind === 'resolve_mismatch' || kind === 'send_quote') return 'high';
  if (ctx.checkIn) return 'low';
  return 'normal';
}

/**
 * A pending approval's priority as time passes (final review, B90): a quote request that has waited two
 * business hours, or a chase whose document is now needed within 48 hours, becomes urgent. It only goes
 * up, so a person's or an earlier rule's urgency is never taken back.
 */
export function agedPriority(
  kind: ApprovalKind,
  current: ApprovalPriority,
  ctx: PriorityContext,
): ApprovalPriority {
  const next = priorityFor(kind, ctx);
  return APPROVAL_PRIORITIES.indexOf(next) < APPROVAL_PRIORITIES.indexOf(current) ? next : current;
}

/** When a pending approval of this kind expires (rules `approvals.expiryHours`). */
export function expiresAtFor(kind: ApprovalKind, createdAt: Date, rules: Rules): Date {
  const hours = rules.approvals.expiryHours;
  const h =
    kind === 'send_quote' || kind === 'send_chase' || kind === 'send_followup' ? hours[kind] : hours.default;
  return new Date(createdAt.getTime() + h * 3_600_000);
}

/** The reasons offered when rejecting (02 §2.5.3); "wrong" reasons create memory candidates. */
export const REJECT_REASONS = [
  { key: 'wrong_price', label: 'Wrong price', wrong: true },
  { key: 'wrong_party', label: 'Wrong customer/shipment', wrong: true },
  // Only offered on a quote priced from rate memory (M14): the remembered price is dismissed.
  { key: 'wrong_rate', label: 'Wrong rate', wrong: true },
  { key: 'not_needed', label: 'Not needed', wrong: false },
  { key: 'handle_myself', label: 'Will handle myself', wrong: false },
  { key: 'other', label: 'Other', wrong: false },
] as const;
export type RejectReason = (typeof REJECT_REASONS)[number]['key'];

/** A quote priced from rate memory (M14): the observation it came from, kept in the drafted payload. */
export function rateMemoryOf(payload: Record<string, unknown>): { observationId: string } | null {
  const m = payload.rateMemory as { observationId?: unknown } | undefined;
  return m && typeof m.observationId === 'string' ? { observationId: m.observationId } : null;
}

/** A field-level diff of two payloads (for edits and memory examples): changed leaf paths. */
export function payloadDiff(
  before: unknown,
  after: unknown,
  path = '',
): Array<{ path: string; before: unknown; after: unknown }> {
  if (
    before !== null &&
    after !== null &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    Array.isArray(before) === Array.isArray(after)
  ) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys].flatMap((k) =>
      payloadDiff(
        (before as Record<string, unknown>)[k],
        (after as Record<string, unknown>)[k],
        path ? `${path}.${k}` : k,
      ),
    );
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ path: path || '(root)', before, after }];
}
