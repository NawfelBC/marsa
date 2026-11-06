import {
  EXTERNAL_KINDS,
  expiresAtFor,
  mergeEdit,
  outboundMessages as draftsOf,
  parsePayload,
  payloadDiff,
  priorityFor,
  rateMemoryOf,
  REJECT_REASONS,
  type PriorityContext,
  type RejectReason,
} from '@marsa/core/approval-kinds';
import { canDecide, requiredRoleFor, type Decider } from '@marsa/core/approvals';
import { signAs, styleMessages } from '@marsa/core/drafts';
import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { APPROVAL_PRIORITIES, type ApprovalKind, type ApprovalPriority } from '@marsa/core/enums';
import { clockTime, shortDate } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { addBusinessHours } from '@marsa/core/freight';
import type { PolicyKey, Rules } from '@marsa/core/rules';
import { and, eq, gte, inArray, like, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { writeAudit } from '../audit';
import { confirmRemembered, dismissObservation } from './rate-memory';
import { clearMismatchFlag } from './check-details';
import { isForwardingOnly } from './forwarding';
import { getRules, getTenant } from './tenants';
import { inTransaction, tenantWhere, unwrap, type TenantDb } from '../scope';
import {
  approvals,
  checks,
  customerInvoices,
  documentRequirements,
  files,
  memoryItems,
  messages,
  outboundMessages,
  quotes,
  rateObservations,
  rateRequestRecipients,
  rateRequests,
  tenderLanes,
  shipmentEvents,
  shipments,
  supplierInvoices,
  tenantCrew,
  tenders,
  users,
} from '../schema';

// The approval queue and its engine (02 §2.5): reading the queue, creating approvals for crew drafts,
// decisions under row locks, and the state changes of the approval executor.

async function pending(scope: TenantDb, where: SQL = eq(approvals.status, 'pending')) {
  return unwrap(scope)
    .select({
      id: approvals.id,
      crewRoleKey: approvals.crewRoleKey,
      kind: approvals.kind,
      title: approvals.title,
      summary: approvals.summary,
      priority: approvals.priority,
      amountMinor: approvals.amountMinor,
      currency: approvals.currency,
      assignedDepartment: approvals.assignedDepartment,
      shipmentId: approvals.shipmentId,
      subjectType: approvals.subjectType,
      subjectId: approvals.subjectId,
      payload: approvals.payload,
      evidence: approvals.evidence,
      requiredRole: approvals.requiredRole,
      expiresAt: approvals.expiresAt,
      createdAt: approvals.createdAt,
      status: approvals.status,
    })
    .from(approvals)
    .where(tenantWhere(scope, approvals.tenantId, where));
}

export type PendingApproval = Awaited<ReturnType<typeof pending>>[number];

/** What policies approved since a time, newest first: the queue's "Done by policy" history (02 §2.5.3). */
export async function policyHistory(scope: TenantDb, since: Date): Promise<PendingApproval[]> {
  const rows = await pending(
    scope,
    and(like(approvals.decisionNote, 'policy:%'), gte(approvals.createdAt, since))!,
  );
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 100);
}

/**
 * Every pending approval, newest first (B104: a queue that reads in time order), including those the
 * user cannot decide: the queue shows them locked with "Needs {role}" (02 §2.5.1).
 */
export async function pendingQueue(scope: TenantDb): Promise<PendingApproval[]> {
  const rows = await pending(scope);
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/**
 * Pending approvals the user can decide (role, amount limits, margin floor), ordered by priority, then
 * newest first (B34: the mockup order; 02 §2.4 said oldest first). The nav badge counts these with the
 * department filter on "All".
 */
export async function pendingForUser(
  scope: TenantDb,
  user: Decider,
  rules: Rules,
): Promise<PendingApproval[]> {
  const rows = await pending(scope);
  return rows
    .filter(
      (a) =>
        canDecide(
          user,
          { kind: a.kind, amountMinor: a.amountMinor, belowMarginFloor: a.payload.belowMarginFloor === true },
          rules,
        ).allowed,
    )
    .sort(
      (a, b) =>
        APPROVAL_PRIORITIES.indexOf(a.priority) - APPROVAL_PRIORITIES.indexOf(b.priority) ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
}

// ---------- The approvals engine (M4, 02 §2.5) ----------

export interface CreateApprovalInput {
  crewRoleKey: CrewRoleKey;
  kind: ApprovalKind;
  title: string;
  summary?: string | null;
  payload: unknown;
  evidence?: Record<string, unknown>;
  subjectType?: string | null;
  subjectId?: string | null;
  shipmentId?: string | null;
  organizationId?: string | null;
  amountMinor?: number | null;
  currency?: string | null;
  confidence?: number | null;
  /** Natural key per kind (`send_quote:{quoteId}`): one live approval per key. */
  idempotencyKey: string;
  priority?: ApprovalPriority;
  priorityContext?: PriorityContext;
  expiresAt?: Date | null;
  /** Audit summary for the crew feed ("Pricing Officer drafted quote Q-1194 for Al Majid Trading"). */
  auditSummary?: string;
  aiCallId?: string | null;
  /**
   * A policy the operator and the tenant switched on approves this draft (02 §2.5.3): it is created
   * `approved` with no person, `decision_note 'policy:<name>'`, and the executor sends it. The caller
   * checks `policyOn` and that the draft is the routine case the policy covers.
   */
  policy?: PolicyKey | null;
}

/** The subject's version when it was drafted, so an approval of something that changed is stopped. */
// Not shipments: a shipment changes all day for reasons that do not touch a draft about it (a flag the
// same scan raised, a document read, a status). A chase is withdrawn when its document arrives and a
// billing finding is reviewed again, so neither needs the shipment frozen (final review, B90).
const SUBJECT_TABLES = {
  quote: quotes,
  supplier_invoice: supplierInvoices,
  customer_invoice: customerInvoices,
  rate_request: rateRequests,
  tender: tenders,
} as const;

async function subjectVersion(
  scope: TenantDb,
  type: string | null | undefined,
  id: string | null | undefined,
) {
  if (!type || !id || !(type in SUBJECT_TABLES) || !z.uuid().safeParse(id).success) return null;
  const table = SUBJECT_TABLES[type as keyof typeof SUBJECT_TABLES];
  const [row] = await unwrap(scope)
    .select({ updatedAt: table.updatedAt })
    .from(table)
    .where(tenantWhere(scope, table.tenantId, eq(table.id, id)))
    .limit(1);
  return row ? row.updatedAt.toISOString() : null;
}

/** Statuses that hold a natural key: a live approval, or one that sent (or tried to send) its effect. */
const KEY_HOLDING = ['pending', 'approved', 'executing', 'executed', 'copied', 'failed'] as const;

/**
 * Creates an approval for a crew member's draft. Idempotent: while an approval with the same natural key
 * is live, or already executed, copied or failed (02 §4.5: a webhook delivered twice must never send a
 * quote twice), the existing one is returned and nothing is created. Only rejected, expired or cancelled
 * approvals free their key for a new draft. An invalid payload is a programming error: it throws.
 */
export async function createApproval(
  scope: TenantDb,
  input: CreateApprovalInput,
  options: { rules: Rules; now: Date },
): Promise<{ id: string; created: boolean; byPolicy?: PolicyKey | null }> {
  const parsed = parsePayload(input.kind, input.payload);
  if (!parsed.ok) throw new Error(`Invalid ${input.kind} payload: ${JSON.stringify(parsed.errors)}`);
  // The tenant's digits in Arabic messages (display.digits), before anyone reads the draft.
  const payload = styleMessages(parsed.payload, options.rules) as Record<string, unknown>;
  const requiredRole = requiredRoleFor(
    {
      kind: input.kind,
      amountMinor: input.amountMinor ?? null,
      belowMarginFloor: payload.belowMarginFloor === true,
    },
    options.rules,
  );
  const version = await subjectVersion(scope, input.subjectType, input.subjectId);
  return inTransaction(scope, async (tx) => {
    // Serialises drafts of the same key, so the check below and the insert see the same state.
    await unwrap(tx).execute(
      sql`select pg_advisory_xact_lock(hashtext(${`approval:${tx.tenantId}:${input.idempotencyKey}`}))`,
    );
    const [held] = await unwrap(tx)
      .select({ id: approvals.id })
      .from(approvals)
      .where(
        tenantWhere(
          tx,
          approvals.tenantId,
          eq(approvals.idempotencyKey, input.idempotencyKey),
          inArray(approvals.status, [...KEY_HOLDING]),
        ),
      )
      .limit(1);
    if (held) return { id: held.id, created: false };
    // A crew member in draft-only mode never sends (02 §2.5): its drafts wait for a person whatever the policy.
    const [crew] = input.policy
      ? await unwrap(tx)
          .select({ mode: tenantCrew.mode })
          .from(tenantCrew)
          .where(tenantWhere(tx, tenantCrew.tenantId, eq(tenantCrew.roleKey, input.crewRoleKey)))
          .limit(1)
      : [];
    const policy = crew?.mode === 'normal' ? (input.policy ?? null) : null;
    // Nobody approved what a policy sends: no colleague's name signs it, only the company.
    const sent = policy && EXTERNAL_KINDS.includes(input.kind) ? await signedBy(tx, payload, null) : payload;
    const [row] = await unwrap(tx)
      .insert(approvals)
      .values({
        tenantId: tx.tenantId,
        crewRoleKey: input.crewRoleKey,
        kind: input.kind,
        title: input.title,
        summary: input.summary ?? null,
        priority: input.priority ?? priorityFor(input.kind, input.priorityContext),
        payload: sent,
        originalPayload: sent,
        evidence: { ...(input.evidence ?? {}), ...(version ? { subjectVersion: version } : {}) },
        subjectType: input.subjectType ?? null,
        subjectId: input.subjectId ?? null,
        shipmentId: input.shipmentId ?? null,
        organizationId: input.organizationId ?? null,
        amountMinor: input.amountMinor ?? null,
        currency: input.currency ?? null,
        requiredRole,
        assignedDepartment: CREW[input.crewRoleKey].department,
        confidence: input.confidence ?? null,
        idempotencyKey: input.idempotencyKey,
        expiresAt:
          input.expiresAt === undefined
            ? expiresAtFor(input.kind, options.now, options.rules)
            : input.expiresAt,
        ...(policy
          ? { status: 'approved' as const, decidedAt: options.now, decisionNote: `policy:${policy}` }
          : {}),
        traceId: tx.ctx.traceId,
        // Business time, like every age and "today" the screens and limits compute from it.
        createdAt: options.now,
        updatedAt: options.now,
      })
      .returning({ id: approvals.id });
    if (!row) throw new Error('approval insert returned no row');
    await writeAudit(tx, {
      action: 'approval.created',
      summary: input.auditSummary ?? `${CREW[input.crewRoleKey].title} drafted “${input.title}”`,
      subjectType: 'approval',
      subjectId: row.id,
      details: { kind: input.kind, idempotencyKey: input.idempotencyKey },
      feed: true,
      aiCallId: input.aiCallId ?? null,
    });
    if (policy)
      await writeAudit(tx, {
        action: 'approval.approved',
        summary: `“${input.title}” approved by policy (${policy})`,
        subjectType: 'approval',
        subjectId: row.id,
        details: { policy },
        feed: true,
        asSystem: true,
      });
    return { id: row.id, created: true, byPolicy: policy };
  });
}

export async function getApproval(scope: TenantDb, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const decider = alias(users, 'decider');
  const [row] = await unwrap(scope)
    .select({ approval: approvals, deciderName: decider.name })
    .from(approvals)
    .leftJoin(decider, eq(decider.id, approvals.decidedBy))
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.id, id)))
    .limit(1);
  return row ? { ...row.approval, deciderName: row.deciderName } : null;
}

/**
 * A memory candidate from a decision (02 §4.1): an edited draft or a "wrong …" rejection becomes an
 * active example for the prompt that drafted it (D20), scoped to the customer.
 */
async function recordMemoryCandidate(
  tx: TenantDb,
  a: typeof approvals.$inferSelect,
  input: { title: string; after: unknown; context: Record<string, unknown>; userId: string },
) {
  await unwrap(tx)
    .insert(memoryItems)
    .values({
      tenantId: tx.tenantId,
      crewRoleKey: a.crewRoleKey,
      promptKey: typeof a.evidence.promptKey === 'string' ? a.evidence.promptKey : `approval.${a.kind}`,
      kind: 'example',
      title: input.title,
      context: { approvalId: a.id, kind: a.kind, ...input.context },
      before: a.originalPayload,
      after: input.after as Record<string, unknown> | null,
      scope: a.organizationId ? { organizationId: a.organizationId } : {},
      sourceApprovalId: a.id,
      createdBy: input.userId,
      active: true,
    });
}

export interface ApprovingUser extends Decider {
  id: string;
  name: string;
}

export type DecisionResult =
  | {
      ok: true;
      status: 'approved' | 'copied' | 'rejected';
      /** True when this exact decision was already made by the same user (a double-click). */
      repeat: boolean;
      /** Changed fields when the payload was edited. */
      diff: Array<{ path: string; before: unknown; after: unknown }>;
      /** B102: a person sends it from their own mailbox (email forwarding). */
      handSend?: boolean;
    }
  | {
      ok: false;
      code:
        | 'not_found'
        | 'decided'
        | 'expired'
        | 'not_allowed'
        | 'invalid'
        | 'changed'
        | 'reason_required'
        | 'rates_expired'
        | 'confirm_checks'
        | 'confirm_rate';
      message: string;
      errors?: Array<{ path: string; message: string }>;
    };

const time = (d: Date | null, tz: string) => (d ? clockTime(d, tz) : '');

type Refusal = Extract<DecisionResult, { ok: false }>;

/**
 * Everything checked before an approval may send, on approve and again on Retry (02 §2.5.3): the user's
 * role and limit (the margin flag always from the drafted payload, never from an edit), checks the user
 * must confirm, a quote's rates still valid, the subject unchanged since drafting, attachments still
 * stored, and a chosen shipment for a link.
 */
async function sendChecks(
  tx: TenantDb,
  a: typeof approvals.$inferSelect,
  payload: Record<string, unknown>,
  input: { user: ApprovingUser; rules: Rules; now: Date; timeZone: string; checksConfirmed?: boolean },
): Promise<Refusal | null> {
  const check = canDecide(
    input.user,
    { kind: a.kind, amountMinor: a.amountMinor, belowMarginFloor: a.payload.belowMarginFloor === true },
    input.rules,
  );
  if (!check.allowed) return { ok: false, code: 'not_allowed', message: check.reason };
  const failed = await failedChecksOf(tx, { ...a, payload });
  if (failed.length > 0 && !input.checksConfirmed) {
    return { ok: false, code: 'confirm_checks', message: `${failed.join('; ')}. Approve anyway?` };
  }
  if (a.kind === 'link_message' && typeof payload.chosenShipmentId !== 'string') {
    return { ok: false, code: 'invalid', message: 'Pick the shipment this email belongs to.' };
  }
  // A quote's rates can expire while it waits (02 §2.5.3 edge case): it is re-priced, never sent stale.
  if (a.kind === 'send_quote' && a.subjectType === 'quote' && a.subjectId) {
    const [q] = await unwrap(tx)
      .select({ validUntil: quotes.validUntil })
      .from(quotes)
      .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, a.subjectId)))
      .limit(1);
    const today = localDateString(input.now, input.timeZone);
    if (q?.validUntil && q.validUntil < today) {
      return {
        ok: false,
        code: 'rates_expired',
        message: `Rates expired on ${shortDate(new Date(`${q.validUntil}T12:00:00Z`), input.timeZone)}. Re-price?`,
      };
    }
  }
  const drafted = typeof a.evidence.subjectVersion === 'string' ? a.evidence.subjectVersion : null;
  if (drafted) {
    const current = await subjectVersion(tx, a.subjectType, a.subjectId);
    if (current && current > drafted) {
      return {
        ok: false,
        code: 'changed',
        message: 'This changed since it was drafted. Refresh to see the new version.',
      };
    }
  }
  const attachmentIds = draftsOf(a.kind, payload).flatMap((m) =>
    m.channel === 'email' ? m.attachments.map((x) => x.fileId) : [],
  );
  if (attachmentIds.length > 0) {
    const stored = await unwrap(tx)
      .select({ id: files.id })
      .from(files)
      .where(tenantWhere(tx, files.tenantId, inArray(files.id, attachmentIds)));
    if (stored.length < new Set(attachmentIds).size) {
      return {
        ok: false,
        code: 'invalid',
        message: 'An attachment is no longer stored. Remove it and try again.',
      };
    }
  }
  return null;
}

/**
 * Open failed checks on what the approval sends (the quote, the invoices), which a person must confirm
 * with "Approve anyway?" (02 §2.5.2). A mismatch resolution is about its failed checks: nothing to confirm.
 */
export async function failedChecksOf(
  scope: TenantDb,
  a: Pick<typeof approvals.$inferSelect, 'kind' | 'subjectType' | 'subjectId' | 'payload'>,
): Promise<string[]> {
  const subjects: Array<{ type: 'quote' | 'supplier_invoice'; id: string }> = [];
  if ((a.kind === 'send_quote' || a.kind === 'send_followup') && typeof a.payload.quoteId === 'string') {
    subjects.push({ type: 'quote', id: a.payload.quoteId });
  }
  if (a.kind === 'post_supplier_invoice' && Array.isArray(a.payload.invoiceIds)) {
    for (const id of a.payload.invoiceIds)
      if (typeof id === 'string') subjects.push({ type: 'supplier_invoice', id });
  }
  if (subjects.length === 0) return [];
  const rows = await unwrap(scope)
    .select({ message: checks.message })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        // A quote under the margin floor is stored as a warning (core quoteChecks) and still needs
        // "Approve anyway?" (02 §2.5.2), on every channel that approves.
        or(eq(checks.result, 'fail'), and(eq(checks.result, 'warn'), eq(checks.kind, 'margin_floor'))),
        eq(checks.status, 'open'),
        or(...subjects.map((x) => and(eq(checks.subjectType, x.type), eq(checks.subjectId, x.id)))),
      ),
    );
  return rows.map((r) => r.message);
}

/**
 * Approve (or edit then approve) a pending approval (02 §2.5.3). Under a row lock: still pending and not
 * expired, the user's role and limit, the edited payload valid for its kind, and the subject unchanged
 * since drafting. A crew member in draft_only mode makes the decision "copied" (nothing is sent). The
 * same user approving again is a successful no-op.
 */
export async function approveApproval(
  scope: TenantDb,
  input: {
    id: string;
    user: ApprovingUser;
    rules: Rules;
    now: Date;
    timeZone: string;
    editedPayload?: unknown;
    /** The user confirmed "Approve anyway?" for failed checks (02 §2.5.2). */
    checksConfirmed?: boolean;
    /** A one-click "Approve & send" from a list: refused when it could not send (draft-only mode). */
    quick?: boolean;
    /** How it was decided, kept with the decision ("via WhatsApp", D6). */
    decisionNote?: string;
    /**
     * The person sends it themselves ("Insert into reply" in Outlook, 02 §2.15): approved by them, marked
     * "copied", and nothing is sent by Marsa.
     */
    asCopy?: boolean;
    /** M14: the person ticked "I confirm this rate" on a quote priced from rate memory. */
    rateConfirmed?: boolean;
  },
): Promise<DecisionResult> {
  return inTransaction(scope, async (tx) => {
    const [a] = await unwrap(tx)
      .select()
      .from(approvals)
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.id)))
      .for('update')
      .limit(1);
    if (!a) return { ok: false, code: 'not_found', message: 'This approval no longer exists.' };
    if (a.status !== 'pending') {
      if (
        a.decidedBy === input.user.id &&
        ['approved', 'executing', 'executed', 'copied'].includes(a.status)
      ) {
        return {
          ok: true,
          status: a.status === 'copied' ? 'copied' : 'approved',
          repeat: true,
          diff: [],
          handSend: handSendOf(a.executionResult) !== null,
        };
      }
      const [by] = a.decidedBy
        ? await unwrap(tx)
            .select({ name: users.name })
            .from(users)
            .where(tenantWhere(tx, users.tenantId, eq(users.id, a.decidedBy)))
            .limit(1)
        : [];
      const verb =
        a.status === 'rejected'
          ? 'Rejected'
          : a.status === 'expired'
            ? 'Expired'
            : a.status === 'cancelled'
              ? 'Cancelled'
              : 'Already approved';
      return {
        ok: false,
        code: 'decided',
        message: by ? `${verb} by ${by.name} at ${time(a.decidedAt, input.timeZone)}.` : `${verb}.`,
      };
    }
    if (a.expiresAt && a.expiresAt <= input.now) {
      return { ok: false, code: 'expired', message: 'This approval has expired.' };
    }
    // Only a message can be copied and sent by hand; a posting or a link must be applied by Marsa.
    if (input.asCopy && !EXTERNAL_KINDS.includes(a.kind)) {
      return { ok: false, code: 'not_allowed', message: 'This approval cannot be sent by hand.' };
    }
    let payload = a.payload;
    let diff: Array<{ path: string; before: unknown; after: unknown }> = [];
    // A price remembered from a past email is evidence until a person says it still holds (02 §3.6b):
    // from the drafted payload, so an edit can never remove the question.
    const memory = a.kind === 'send_quote' ? rateMemoryOf(a.payload) : null;
    if (memory && !input.rateConfirmed) {
      return {
        ok: false,
        code: 'confirm_rate',
        message: 'Tick "I confirm this rate" first: the price comes from rate memory and must be checked.',
      };
    }
    // The remembered price must still be there and not set aside since the draft was made.
    if (memory) {
      const [o] = await unwrap(tx)
        .select({ status: rateObservations.status, kind: rateObservations.kind })
        .from(rateObservations)
        .where(tenantWhere(tx, rateObservations.tenantId, eq(rateObservations.id, memory.observationId)))
        .limit(1);
      if (!o || o.status === 'dismissed' || o.kind !== 'bought')
        return {
          ok: false,
          code: 'changed',
          message:
            'The remembered rate this quote was priced from was dismissed or read again. Re-price the quote.',
        };
    }
    if (input.editedPayload !== undefined) {
      const merged = mergeEdit(a.kind, a.payload, input.editedPayload);
      if (!merged.ok)
        return {
          ok: false,
          code: 'invalid',
          message: 'Fix the draft before approving.',
          errors: merged.errors,
        };
      payload = merged.payload as Record<string, unknown>;
      diff = payloadDiff(a.payload, payload);
    }
    const blocked = await sendChecks(tx, a, payload, input);
    if (blocked) return blocked;
    const [crew] = await unwrap(tx)
      .select({ mode: tenantCrew.mode })
      .from(tenantCrew)
      .where(tenantWhere(tx, tenantCrew.tenantId, eq(tenantCrew.roleKey, a.crewRoleKey)))
      .limit(1);
    // Draft-only is about what leaves the building (02 §2.5): an internal decision (a link) still applies.
    let status: 'approved' | 'copied' =
      input.asCopy || (crew?.mode === 'draft_only' && EXTERNAL_KINDS.includes(a.kind))
        ? 'copied'
        : 'approved';
    // A pilot client on email forwarding (B102): Marsa cannot send from their mailbox, so an approved
    // email is ready for a person to send from it, and nothing is sent by Marsa.
    const handSend =
      status === 'approved' && EXTERNAL_KINDS.includes(a.kind) && (await needsHandSend(tx, a.kind, payload));
    if (handSend) status = 'copied';
    if (status === 'copied' && input.quick) {
      return {
        ok: false,
        code: 'not_allowed',
        message: handSend
          ? 'Marsa cannot send from your mailbox: open it to send it yourself.'
          : 'This crew member is in draft-only mode: open it to copy the text.',
      };
    }
    const edited = a.edited || diff.length > 0;
    // The person approving signs what goes out (general.signatureByUser); it is not an edit of theirs.
    if (input.rules.general.signatureByUser && EXTERNAL_KINDS.includes(a.kind))
      payload = await signedBy(tx, payload, input.user.name);
    const kept = new Set(invoiceIdsOf(payload));
    await releaseInvoices(
      tx,
      a.kind,
      invoiceIdsOf(a.payload).filter((i) => !kept.has(i)),
      input.now,
    );
    await unwrap(tx)
      .update(approvals)
      .set({
        status,
        payload,
        edited,
        decidedBy: input.user.id,
        decidedAt: input.now,
        decidedByOperatorId: tx.ctx.actor.operatorId ?? null,
        updatedAt: input.now,
        ...(input.decisionNote ? { decisionNote: input.decisionNote } : {}),
        ...(handSend ? { executionResult: HAND_SEND_READY } : {}),
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, a.id)));
    // A copied quote is sent by the person (Outlook's reply, draft-only mode): follow-ups count from now.
    // One sent from the client's own mailbox counts from when they mark it sent.
    if (!handSend && status === 'copied' && a.kind === 'send_quote' && typeof payload.quoteId === 'string')
      await markQuoteSent(tx, payload.quoteId, input.now);
    // Confirmed: the remembered price becomes a rate on the tenant's "Rate memory (confirmed)" sheet.
    if (memory)
      await confirmRemembered(tx, memory.observationId, {
        userId: input.user.id,
        now: input.now,
        timeZone: input.timeZone,
        maxAgeDays: input.rules.pricing.rateMemory.maxAgeDays,
      });
    if (diff.length > 0) {
      await recordMemoryCandidate(tx, a, {
        title: `Edited “${a.title}”`,
        after: payload,
        context: { changed: diff.map((d) => d.path) },
        userId: input.user.id,
      });
    }
    await writeAudit(tx, {
      action:
        status === 'copied' ? 'approval.copied' : edited ? 'approval.approved_edited' : 'approval.approved',
      summary:
        status === 'copied'
          ? handSend
            ? `${input.user.name} approved “${a.title}” to send from their own mailbox (email forwarding: Marsa does not send it)`
            : input.asCopy
              ? `${input.user.name} put “${a.title}” into an Outlook reply to send it themselves`
              : `${input.user.name} copied “${a.title}” (draft-only mode: nothing was sent)`
          : `${input.user.name} approved${edited ? ' an edited version of' : ''} “${a.title}”`,
      subjectType: 'approval',
      subjectId: a.id,
      details: {
        kind: a.kind,
        edited,
        ...(diff.length ? { diff } : {}),
        ...(handSend ? { handSend: true } : {}),
      },
    });
    return { ok: true, status, repeat: false, diff, handSend };
  });
}

/** Each message of the payload signed by `approver` instead of the colleague the draft named. */
async function signedBy(tx: TenantDb, payload: Record<string, unknown>, approver: string | null) {
  const [tenant, team] = await Promise.all([
    getTenant(tx),
    unwrap(tx)
      .select({ name: users.name })
      .from(users)
      .where(tenantWhere(tx, users.tenantId, ne(users.role, 'operator'))),
  ]);
  const sign = (m: unknown) => {
    if (!m || typeof m !== 'object' || typeof (m as { body?: unknown }).body !== 'string') return m;
    const message = m as { body: string };
    return {
      ...message,
      body: signAs(message.body, { signers: team.map((u) => u.name), approver, company: tenant.name }),
    };
  };
  return {
    ...payload,
    ...('message' in payload ? { message: sign(payload.message) } : {}),
    ...(Array.isArray(payload.requests)
      ? {
          requests: payload.requests.map((r: unknown) =>
            r && typeof r === 'object' ? { ...r, message: sign((r as { message?: unknown }).message) } : r,
          ),
        }
      : {}),
  };
}

const invoiceIdsOf = (payload: Record<string, unknown>): string[] =>
  Array.isArray(payload.invoiceIds)
    ? payload.invoiceIds.filter((i): i is string => typeof i === 'string')
    : [];

/**
 * Invoices a `post_supplier_invoice` approval no longer holds (rejected, withdrawn, failed for good, or
 * taken out of the batch by an edit) go back to "ready to post", so they reach the next batch instead of
 * vanishing between the lists. Flagged invoices keep their flag.
 */
async function releaseInvoices(tx: TenantDb, kind: string, ids: string[], now: Date) {
  if (kind !== 'post_supplier_invoice' || ids.length === 0) return;
  await unwrap(tx)
    .update(supplierInvoices)
    .set({ status: 'ready_to_post', updatedAt: now })
    .where(
      tenantWhere(
        tx,
        supplierInvoices.tenantId,
        inArray(supplierInvoices.id, ids),
        eq(supplierInvoices.status, 'pending_approval'),
      ),
    );
}

/**
 * A quote whose send approval was turned down goes back to a person as a draft (final review, B90): it
 * no longer waits for an approval that will never come, and can be edited, re-priced or marked lost.
 */
async function releaseQuote(tx: TenantDb, kind: string, payload: Record<string, unknown>, now: Date) {
  const quoteId = typeof payload.quoteId === 'string' ? payload.quoteId : null;
  if (kind !== 'send_quote' || !quoteId) return;
  await unwrap(tx)
    .update(quotes)
    .set({ status: 'draft', updatedAt: now })
    .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, quoteId), eq(quotes.status, 'pending_approval')));
}

/** Reject with a reason (02 §2.5.3); "Other" needs a note. */
export async function rejectApproval(
  scope: TenantDb,
  input: {
    id: string;
    user: ApprovingUser;
    reason: RejectReason;
    note: string | null;
    rules: Rules;
    now: Date;
    timeZone: string;
  },
): Promise<DecisionResult> {
  const note = input.note?.trim() || null;
  if (input.reason === 'other' && !note) {
    return { ok: false, code: 'reason_required', message: 'Say why in a few words.' };
  }
  return inTransaction(scope, async (tx) => {
    const [a] = await unwrap(tx)
      .select()
      .from(approvals)
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.id)))
      .for('update')
      .limit(1);
    if (!a) return { ok: false, code: 'not_found', message: 'This approval no longer exists.' };
    if (a.status !== 'pending') {
      if (a.status === 'rejected' && a.decidedBy === input.user.id)
        return { ok: true, status: 'rejected', repeat: true, diff: [] };
      return { ok: false, code: 'decided', message: 'This was already decided.' };
    }
    // Saying no needs the same authority as saying yes (B124): otherwise any staff member could kill an
    // owner-level quote or a finance batch. The system withdraws its own drafts with cancelApproval.
    const check = canDecide(
      input.user,
      { kind: a.kind, amountMinor: a.amountMinor, belowMarginFloor: a.payload.belowMarginFloor === true },
      input.rules,
    );
    if (!check.allowed) return { ok: false, code: 'not_allowed', message: check.reason };
    const label = REJECT_REASONS.find((r) => r.key === input.reason)!.label;
    await unwrap(tx)
      .update(approvals)
      .set({
        status: 'rejected',
        decidedBy: input.user.id,
        decidedAt: input.now,
        decisionNote: note ? `${input.reason}: ${note}` : input.reason,
        decidedByOperatorId: tx.ctx.actor.operatorId ?? null,
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, a.id)));
    await releaseInvoices(tx, a.kind, invoiceIdsOf(a.payload), input.now);
    await releaseQuote(tx, a.kind, a.payload, input.now);
    if (a.kind === 'send_rate_requests') await rateRequestsTurnedDown(tx, a.payload, input.now);
    // "Wrong rate" on a quote priced from rate memory: that price is never used again.
    const memory = a.kind === 'send_quote' ? rateMemoryOf(a.payload) : null;
    if (memory && input.reason === 'wrong_rate') await dismissObservation(tx, memory.observationId);
    if (REJECT_REASONS.find((r) => r.key === input.reason)?.wrong) {
      await recordMemoryCandidate(tx, a, {
        title: `Rejected “${a.title}”: ${label}`,
        after: null,
        context: { rejectReason: input.reason, note },
        userId: input.user.id,
      });
    }
    await writeAudit(tx, {
      action: 'approval.rejected',
      summary: `${input.user.name} rejected “${a.title}”: ${label}${note ? ` (${note})` : ''}`,
      subjectType: 'approval',
      subjectId: a.id,
      details: { kind: a.kind, reason: input.reason, note },
    });
    return { ok: true, status: 'rejected', repeat: false, diff: [] };
  });
}

/**
 * Rate requests a person turned down: the request is closed and the quote goes to a person, so it does
 * not wait for partner rates that were never asked for.
 */
async function rateRequestsTurnedDown(tx: TenantDb, payload: Record<string, unknown>, now: Date) {
  const requestId = typeof payload.rateRequestId === 'string' ? payload.rateRequestId : null;
  if (!requestId) return;
  const [request] = await unwrap(tx)
    .update(rateRequests)
    .set({ status: 'closed', updatedAt: now })
    .where(tenantWhere(tx, rateRequests.tenantId, eq(rateRequests.id, requestId)))
    .returning({ quoteId: rateRequests.quoteId, lane: rateRequests.lane });
  // A tender's gap lanes asked in it can be asked again (02 §3.12 step 5).
  const laneIds = Array.isArray(request?.lane.tenderLaneIds) ? (request.lane.tenderLaneIds as string[]) : [];
  if (laneIds.length)
    await unwrap(tx)
      .update(tenderLanes)
      .set({ notes: null })
      .where(
        tenantWhere(
          tx,
          tenderLanes.tenantId,
          inArray(tenderLanes.id, laneIds),
          eq(tenderLanes.source, 'gap'),
          sql`${tenderLanes.notes} like 'Asked partners%'`,
        ),
      );
  if (!request?.quoteId) return;
  await unwrap(tx)
    .update(quotes)
    .set({
      status: 'draft',
      handedToPersonReason: 'Partner rate requests were not sent: price it by hand',
      updatedAt: now,
    })
    .where(
      tenantWhere(
        tx,
        quotes.tenantId,
        eq(quotes.id, request.quoteId),
        inArray(quotes.status, ['needs_rates', 'pricing']),
      ),
    );
}

/**
 * "Escalate" (02 §2.15): a pending approval is given to a manager or the owner with a note; the caller
 * notifies them. Returns the approval's title, or null when it is no longer pending or the person cannot take it.
 */
export async function escalateApproval(
  scope: TenantDb,
  input: { id: string; toUserId: string; note: string; byName: string; byUserId: string; now: Date },
): Promise<{ title: string; toName: string } | null> {
  return inTransaction(scope, async (tx) => {
    const [to] = await unwrap(tx)
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        tenantWhere(
          tx,
          users.tenantId,
          eq(users.id, input.toUserId),
          eq(users.isActive, true),
          inArray(users.role, ['manager', 'owner']),
          ne(users.id, input.byUserId),
        ),
      )
      .limit(1);
    // A manager or the owner, and someone other than the person passing it on (02 §2.15).
    if (!to) return null;
    const rows = await unwrap(tx)
      .update(approvals)
      .set({ assignedUserId: to.id, updatedAt: input.now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.id), eq(approvals.status, 'pending')))
      .returning({ title: approvals.title });
    if (rows.length === 0) return null;
    await writeAudit(tx, {
      action: 'approval.escalated',
      summary: `${input.byName} passed “${rows[0]!.title}” to ${to.name}${input.note ? `: ${input.note}` : ''}`,
      subjectType: 'approval',
      subjectId: input.id,
      details: { toUserId: to.id, note: input.note },
    });
    return { title: rows[0]!.title, toName: to.name };
  });
}

/** The pending approval of a kind for a subject (a quote's `send_quote` draft), if any. */
export async function pendingForSubject(
  scope: TenantDb,
  input: { subjectType: string; subjectId: string; kind: ApprovalKind },
) {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id, payload: approvals.payload })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.subjectType, input.subjectType),
        eq(approvals.subjectId, input.subjectId),
        eq(approvals.kind, input.kind),
        eq(approvals.status, 'pending'),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Whether an approval of a kind for a subject was approved and has not run yet (queued, held by a limit
 * or executing): the crew must not draft around it, or both would go out.
 */
export async function decidedForSubject(
  scope: TenantDb,
  input: { subjectType: string; subjectId: string; kind: ApprovalKind },
): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.subjectType, input.subjectType),
        eq(approvals.subjectId, input.subjectId),
        eq(approvals.kind, input.kind),
        inArray(approvals.status, ['approved', 'executing']),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The crew withdraws a pending approval whose reason disappeared (D10): the document arrived, the invoice was paid. */
export async function cancelApproval(scope: TenantDb, id: string, note: string, now: Date): Promise<boolean> {
  return inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(approvals)
      .set({ status: 'cancelled', decisionNote: note, updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'pending')))
      .returning({ title: approvals.title, kind: approvals.kind, payload: approvals.payload });
    if (rows.length === 0) return false;
    await releaseInvoices(tx, rows[0]!.kind, invoiceIdsOf(rows[0]!.payload), now);
    if (rows[0]!.kind === 'send_rate_requests') await rateRequestsTurnedDown(tx, rows[0]!.payload, now);
    await writeAudit(tx, {
      action: 'approval.cancelled',
      summary: `“${rows[0]!.title}” was withdrawn: ${note}`,
      subjectType: 'approval',
      subjectId: id,
    });
    return true;
  });
}

/**
 * The crew drafts a pending approval again (a rule confirmed after it was drafted): payload and evidence
 * replaced, only while nobody has decided or edited it, so a person's words are never overwritten.
 */
export async function replacePendingDraft(
  scope: TenantDb,
  input: { id: string; payload: Record<string, unknown>; evidence: Record<string, unknown>; now: Date },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(approvals)
    .set({
      payload: input.payload,
      originalPayload: input.payload,
      evidence: input.evidence,
      updatedAt: input.now,
    })
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.id, input.id),
        eq(approvals.status, 'pending'),
        sql`${approvals.payload} = ${approvals.originalPayload}`,
      ),
    )
    .returning({ id: approvals.id });
  return rows.length > 0;
}

// ---------- Execution (the approval executor job, 04 §5) ----------

/**
 * Claims an approved approval for execution under a row lock: `approved` becomes `executing` with one
 * more attempt. Anything else is not executed (null). An execution left `executing` by a dead worker is
 * never re-claimed here: recovery marks it failed, because a message may already have gone out.
 */
export async function claimForExecution(scope: TenantDb, id: string, now: Date) {
  return inTransaction(scope, async (tx) => {
    const [claimed] = await unwrap(tx)
      .update(approvals)
      .set({ status: 'executing', attempts: sql`${approvals.attempts} + 1`, updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'approved')))
      .returning();
    return claimed ?? null;
  });
}

/** A quote that went out, by Marsa or by a person from their own mailbox: sent, with its reply time. */
async function markQuoteSent(tx: TenantDb, quoteId: string, now: Date) {
  await unwrap(tx)
    .update(quotes)
    .set({
      status: 'sent',
      sentAt: now,
      updatedAt: now,
      // Request received → sent (02 §3.6 step 14), the figure behind "median first reply".
      firstReplySeconds: sql`greatest(0, extract(epoch from (${now}::timestamptz - coalesce(${quotes.requestReceivedAt}, ${quotes.createdAt}))))::int`,
    })
    .where(
      tenantWhere(
        tx,
        quotes.tenantId,
        eq(quotes.id, quoteId),
        inArray(quotes.status, ['draft', 'pending_approval']),
      ),
    );
}

/**
 * What a sent approval changes besides itself (04 §5): the quote becomes sent, a chase or reminder is
 * counted, rate requests go out, and the shipment's timeline shows it. Same transaction as "executed".
 */
async function applyExecutionEffects(tx: TenantDb, a: typeof approvals.$inferSelect, now: Date) {
  const p = a.payload;
  const id = (v: unknown) => (typeof v === 'string' ? v : null);
  if (a.kind === 'send_quote' && id(p.quoteId)) await markQuoteSent(tx, id(p.quoteId)!, now);
  // An unbilled cost billed on (02 §3.10 step 4): its finding on the shipment is resolved.
  if (a.kind === 'bill_unbilled_cost' && id(p.shipmentId) && id(p.chargeCode)) {
    await unwrap(tx)
      .update(checks)
      .set({ status: 'resolved', resolution: 'requested_amendment', resolvedAt: now, approvalId: a.id })
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          eq(checks.kind, 'unbilled_cost'),
          eq(checks.subjectType, 'shipment'),
          eq(checks.subjectId, id(p.shipmentId)!),
          eq(checks.field, id(p.chargeCode)!),
          eq(checks.status, 'open'),
        ),
      );
  }
  // The tender went to the customer (02 §3.12 step 7): it is complete.
  if (a.kind === 'submit_tender' && id(p.tenderId)) {
    await unwrap(tx)
      .update(tenders)
      .set({ status: 'completed', updatedAt: now })
      .where(tenantWhere(tx, tenders.tenantId, eq(tenders.id, id(p.tenderId)!)));
  }
  if (a.kind === 'send_followup' && id(p.quoteId)) {
    await unwrap(tx)
      .update(quotes)
      .set({ followupCount: sql`${quotes.followupCount} + 1`, lastFollowupAt: now })
      .where(tenantWhere(tx, quotes.tenantId, eq(quotes.id, id(p.quoteId)!)));
  }
  if (a.kind === 'send_chase' && id(p.requirementId)) {
    const ids = [
      id(p.requirementId)!,
      ...(Array.isArray(p.alsoRequirementIds)
        ? p.alsoRequirementIds.filter((r): r is string => !!id(r))
        : []),
    ];
    await unwrap(tx)
      .update(documentRequirements)
      .set({ chaseCount: sql`${documentRequirements.chaseCount} + 1`, lastChasedAt: now, snoozedUntil: null })
      .where(tenantWhere(tx, documentRequirements.tenantId, inArray(documentRequirements.id, ids)));
    // A combined chase is news on every shipment it asked about (the approval's own shipment below).
    const others = await unwrap(tx)
      .selectDistinct({ shipmentId: documentRequirements.shipmentId })
      .from(documentRequirements)
      .where(tenantWhere(tx, documentRequirements.tenantId, inArray(documentRequirements.id, ids)));
    const extra = others.map((o) => o.shipmentId).filter((s) => s !== a.shipmentId);
    if (extra.length) {
      await unwrap(tx)
        .insert(shipmentEvents)
        .values(
          extra.map((shipmentId) => ({
            tenantId: tx.tenantId,
            shipmentId,
            kind: 'chase_sent' as const,
            title: `Sent: ${a.title}`,
            actorType: 'crew' as const,
            actorRoleKey: a.crewRoleKey,
            approvalId: a.id,
            occurredAt: now,
          })),
        );
    }
  }
  if (a.kind === 'send_payment_reminder' && Array.isArray(p.invoiceIds) && p.invoiceIds.length > 0) {
    await unwrap(tx)
      .update(customerInvoices)
      .set({ reminderCount: sql`${customerInvoices.reminderCount} + 1`, lastReminderAt: now })
      .where(
        tenantWhere(tx, customerInvoices.tenantId, inArray(customerInvoices.id, p.invoiceIds as string[])),
      );
  }
  if (a.kind === 'send_rate_requests' && id(p.rateRequestId)) {
    // The deadline runs from when the requests go out (02 §3.7 step 3), not from when they were drafted:
    // an approval that waited overnight still gives partners the time the email promises.
    const rules = await getRules(tx);
    const g = rules.general;
    const deadline = addBusinessHours(now, rules.procurement.responseDeadlineBusinessHours, {
      timeZone: (await getTenant(tx)).timezone,
      workingDays: g.workingDays,
      publicHolidays: g.publicHolidays,
      workdayStart: g.workdayStart,
      workdayEnd: g.workdayEnd,
    });
    const sent = await unwrap(tx)
      .update(rateRequests)
      .set({
        status: 'sent',
        deadlineAt: deadline,
        // When they went out: the chase comes at a share of the time from here to the deadline.
        lane: sql`${rateRequests.lane} || ${JSON.stringify({ sentAt: now.toISOString() })}::jsonb`,
        updatedAt: now,
      })
      .where(
        tenantWhere(
          tx,
          rateRequests.tenantId,
          eq(rateRequests.id, id(p.rateRequestId)!),
          eq(rateRequests.status, 'drafted'),
        ),
      )
      .returning({ id: rateRequests.id });
    // Partners the approver unticked were never asked: they are no longer recipients.
    const asked = (Array.isArray(p.requests) ? p.requests : [])
      .map((r) => (r as { partnerOrganizationId?: unknown }).partnerOrganizationId)
      .filter((v): v is string => typeof v === 'string');
    if (sent.length && asked.length) {
      await unwrap(tx)
        .delete(rateRequestRecipients)
        .where(
          tenantWhere(
            tx,
            rateRequestRecipients.tenantId,
            eq(rateRequestRecipients.rateRequestId, id(p.rateRequestId)!),
            notInArray(rateRequestRecipients.partnerId, asked),
            // A supplier no contact fitted stays listed, not asked (B271).
            ne(rateRequestRecipients.status, 'needs_pick'),
          ),
        );
    }
    // Each recipient's contact is the one the approved email went to (B271): the approver may have
    // changed the address; one no contact holds is the company's, not a contact's.
    if (sent.length)
      for (const r of Array.isArray(p.requests) ? p.requests : []) {
        const req = r as { partnerOrganizationId?: unknown; message?: { to?: unknown } };
        if (typeof req.partnerOrganizationId !== 'string') continue;
        const to = Array.isArray(req.message?.to)
          ? (req.message.to as Array<{ contactId?: unknown; email?: unknown }>)
          : [];
        const first = to.find((x) => typeof x.contactId === 'string' && typeof x.email === 'string');
        await unwrap(tx)
          .update(rateRequestRecipients)
          .set({
            contactId: first
              ? sql`(select c.id from contacts c where c.tenant_id = ${tx.tenantId} and c.id = ${first.contactId as string}::uuid and c.organization_id = ${req.partnerOrganizationId}::uuid and lower(trim(c.email)) = ${String(first.email).trim().toLowerCase()})`
              : null,
          })
          .where(
            tenantWhere(
              tx,
              rateRequestRecipients.tenantId,
              eq(rateRequestRecipients.rateRequestId, id(p.rateRequestId)!),
              eq(rateRequestRecipients.partnerId, req.partnerOrganizationId),
            ),
          );
      }
  }
  if (a.kind === 'resolve_mismatch' && Array.isArray(p.checkIds) && p.checkIds.length > 0) {
    // Asked for a correction: the mismatch stays open until the corrected document arrives (B54).
    const accepted = p.resolution === 'accept_as_is';
    await unwrap(tx)
      .update(checks)
      .set(
        accepted
          ? { status: 'resolved', resolution: 'accepted_difference', resolvedAt: now }
          : { resolution: 'requested_amendment' },
      )
      .where(
        tenantWhere(
          tx,
          checks.tenantId,
          inArray(checks.id, p.checkIds as string[]),
          eq(checks.status, 'open'),
        ),
      );
    if (accepted && a.shipmentId) await clearMismatchFlag(tx, a.shipmentId, now);
  }
  // Posting a bill is not shipment news; the invoice keeps its own record.
  if (a.shipmentId && a.kind !== 'link_message' && a.kind !== 'post_supplier_invoice') {
    await unwrap(tx)
      .insert(shipmentEvents)
      .values({
        tenantId: tx.tenantId,
        shipmentId: a.shipmentId,
        kind: a.kind === 'send_quote' ? 'quote_sent' : a.kind === 'send_chase' ? 'chase_sent' : 'note',
        title: `Sent: ${a.title}`,
        actorType: 'crew',
        actorRoleKey: a.crewRoleKey,
        approvalId: a.id,
        occurredAt: now,
      });
  }
}

export async function markExecuted(
  scope: TenantDb,
  id: string,
  result: Record<string, unknown>,
  now: Date,
  summary: string,
) {
  await inTransaction(scope, async (tx) => {
    const [a] = await unwrap(tx)
      .update(approvals)
      .set({
        status: 'executed',
        executedAt: now,
        executionResult: result,
        executionError: null,
        updatedAt: now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id)))
      .returning();
    if (a) await applyExecutionEffects(tx, a, now);
    await writeAudit(tx, {
      action: 'approval.executed',
      summary,
      subjectType: 'approval',
      subjectId: id,
      feed: true,
    });
  });
}

/**
 * The reason for an approved message disappeared before it left (D10: the invoice was paid since): the
 * executor withdraws it instead of sending, with the reason shown on the approval.
 */
export async function cancelAtExecution(scope: TenantDb, id: string, note: string, now: Date): Promise<void> {
  await inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(approvals)
      .set({ status: 'cancelled', decisionNote: note, updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'executing')))
      .returning({ title: approvals.title });
    if (rows.length === 0) return;
    await writeAudit(tx, {
      action: 'approval.cancelled',
      summary: `“${rows[0]!.title}” was not sent: ${note}`,
      subjectType: 'approval',
      subjectId: id,
      feed: true,
    });
  });
}

/** An approved email a person sends from their own mailbox (B102): "Ready to send from your mailbox". */
export const HAND_SEND_READY = { handSend: { reason: 'forwarding', sentAt: null, sentBy: null } } as const;

export interface HandSend {
  reason: 'forwarding';
  sentAt: string | null;
  sentBy: string | null;
}

/** The hand-send state of an approval, or null when Marsa sends it itself. */
export function handSendOf(executionResult: unknown): HandSend | null {
  const h = (executionResult as { handSend?: unknown } | null)?.handSend;
  if (!h || typeof h !== 'object') return null;
  const v = h as Record<string, unknown>;
  return {
    reason: 'forwarding',
    sentAt: typeof v.sentAt === 'string' ? v.sentAt : null,
    sentBy: typeof v.sentBy === 'string' ? v.sentBy : null,
  };
}

/** Every message is an email and the tenant receives mail only by forwarding: a person sends it. */
async function needsHandSend(tx: TenantDb, kind: ApprovalKind, payload: unknown): Promise<boolean> {
  const drafts = draftsOf(kind, payload);
  return drafts.length > 0 && drafts.every((d) => d.channel === 'email') && (await isForwardingOnly(tx));
}

/**
 * The executor found an email it must not send (B102: the tenant is on forwarding; anything else of the
 * approval was sent): the approval waits for a person to send the email from their own mailbox.
 */
export async function markReadyForHandSend(scope: TenantDb, id: string, now: Date) {
  await inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(approvals)
      // Kept with what was already sent (a WhatsApp part of the same approval).
      .set({
        status: 'copied',
        executionResult: sql`coalesce(${approvals.executionResult}, '{}'::jsonb) || ${JSON.stringify(HAND_SEND_READY)}::jsonb`,
        updatedAt: now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'executing')))
      .returning({ title: approvals.title });
    if (rows.length === 0) return;
    await writeAudit(tx, {
      action: 'approval.copied',
      summary: `“${rows[0]!.title}” is ready to send from the client’s own mailbox (email forwarding: Marsa does not send email)`,
      subjectType: 'approval',
      subjectId: id,
      details: { handSend: true },
    });
  });
}

/**
 * A person sent an approved email from their own mailbox and says so (B102). Audited as a manual send;
 * the approval then counts as executed (a quote sent, a follow-up done). Marking it twice is a no-op.
 */
export async function markHandSent(
  scope: TenantDb,
  input: { id: string; user: { id: string; name: string }; now: Date },
): Promise<{ ok: true; repeat: boolean } | { ok: false; message: string }> {
  return inTransaction(scope, async (tx) => {
    const [a] = await unwrap(tx)
      .select()
      .from(approvals)
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.id)))
      .for('update')
      .limit(1);
    const hand = a ? handSendOf(a.executionResult) : null;
    if (!a || !hand) return { ok: false, message: 'This approval is not waiting to be sent by hand.' };
    if (hand.sentAt) return { ok: true, repeat: true };
    if (a.status !== 'copied')
      return { ok: false, message: 'This approval is not waiting to be sent by hand.' };
    const [updated] = await unwrap(tx)
      .update(approvals)
      .set({
        status: 'executed',
        executedAt: input.now,
        executionResult: {
          ...(a.executionResult ?? {}),
          handSend: { ...hand, sentAt: input.now.toISOString(), sentBy: input.user.id },
        },
        updatedAt: input.now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, a.id)))
      .returning();
    if (updated) await applyExecutionEffects(tx, updated, input.now);
    await writeAudit(tx, {
      action: 'approval.sent_by_hand',
      summary: `${input.user.name} sent “${a.title}” from their own mailbox`,
      subjectType: 'approval',
      subjectId: a.id,
      details: { kind: a.kind, manualSend: true },
      feed: true,
    });
    return { ok: true, repeat: false };
  });
}

/**
 * The crew member was switched to draft-only after the approval: nothing is sent, the approval becomes
 * "copied" like a draft-only decision (04 §5: the executor checks the crew mode).
 */
export async function markCopiedAtExecution(scope: TenantDb, id: string, now: Date) {
  await inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(approvals)
      .set({ status: 'copied', updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'executing')))
      .returning({ title: approvals.title });
    if (rows.length === 0) return;
    await writeAudit(tx, {
      action: 'approval.copied',
      summary: `“${rows[0]!.title}” was not sent: the crew member is in draft-only mode`,
      subjectType: 'approval',
      subjectId: id,
    });
  });
}

/**
 * A sent email came back (02 §3.3 edge case: a chase bounced): the approval is failed with the reason,
 * visible with Retry like any failed send, and the person who approved it is returned to be told.
 */
export async function markBounced(
  scope: TenantDb,
  id: string,
  reason: string,
  now: Date,
): Promise<{ title: string; decidedBy: string | null } | null> {
  return inTransaction(scope, async (tx) => {
    const [row] = await unwrap(tx)
      .update(approvals)
      .set({
        status: 'failed',
        executionError: `The email bounced: ${reason}`.slice(0, 2000),
        updatedAt: now,
      })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'executed')))
      .returning({ title: approvals.title, decidedBy: approvals.decidedBy });
    if (!row) return null;
    await writeAudit(tx, {
      action: 'approval.bounced',
      summary: `“${row.title}” bounced: ${reason.slice(0, 160)}`,
      subjectType: 'approval',
      subjectId: id,
      feed: true,
    });
    return row;
  });
}

/**
 * Held by an outbound limit (02 §4.7: the tenant's hourly email rate, WhatsApp hours): back to `approved`
 * without counting the attempt; the executor queues it again for later.
 */
export async function holdExecution(scope: TenantDb, id: string, reason: string, now: Date): Promise<void> {
  await unwrap(scope)
    .update(approvals)
    .set({
      status: 'approved',
      attempts: sql`greatest(${approvals.attempts} - 1, 0)`,
      executionError: reason.slice(0, 2000),
      updatedAt: now,
    })
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'executing')));
}

/**
 * A failed attempt: back to `approved` so the queue's retry can claim it again, or `failed` after the last
 * attempt (visible to users with a Retry button, 02 §2.5.3).
 */
export async function markExecutionFailed(
  scope: TenantDb,
  id: string,
  error: string,
  final: boolean,
  now: Date,
) {
  await inTransaction(scope, async (tx) => {
    const rows = await unwrap(tx)
      .update(approvals)
      .set({ status: final ? 'failed' : 'approved', executionError: error.slice(0, 2000), updatedAt: now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, id)))
      .returning({ title: approvals.title, kind: approvals.kind, payload: approvals.payload });
    if (final) {
      await releaseInvoices(tx, rows[0]?.kind ?? '', invoiceIdsOf(rows[0]?.payload ?? {}), now);
      await writeAudit(tx, {
        action: 'approval.failed',
        summary: `“${rows[0]?.title ?? id}” could not be sent: ${error.slice(0, 200)}`,
        subjectType: 'approval',
        subjectId: id,
        feed: true,
      });
    }
  });
}

/**
 * A user retries a failed approval (02 §2.5.3): the same checks as approving (role and limit, failed
 * checks, rates, subject unchanged, attachments), then it goes back to approved and is executed again.
 */
export async function retryFailed(
  scope: TenantDb,
  input: {
    id: string;
    user: ApprovingUser;
    rules: Rules;
    now: Date;
    timeZone: string;
    checksConfirmed?: boolean;
  },
): Promise<{ ok: true } | Refusal> {
  return inTransaction(scope, async (tx) => {
    const [a] = await unwrap(tx)
      .select()
      .from(approvals)
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, input.id)))
      .for('update')
      .limit(1);
    if (!a) return { ok: false, code: 'not_found', message: 'This approval no longer exists.' };
    if (a.status !== 'failed')
      return { ok: false, code: 'decided', message: 'Only a failed approval can be retried.' };
    const blocked = await sendChecks(tx, a, a.payload, input);
    if (blocked) return blocked;
    if (a.kind === 'post_supplier_invoice') {
      // A failed posting released its invoices; one taken into a newer batch since is posted from there.
      const ids = invoiceIdsOf(a.payload);
      const held = ids.length
        ? await unwrap(tx)
            .select({ id: supplierInvoices.id })
            .from(supplierInvoices)
            .where(
              tenantWhere(
                tx,
                supplierInvoices.tenantId,
                inArray(supplierInvoices.id, ids),
                eq(supplierInvoices.status, 'pending_approval'),
              ),
            )
        : [];
      if (held.length > 0) {
        return {
          ok: false,
          code: 'not_allowed',
          message: 'Some of these invoices are in a newer batch now: post them from there.',
        };
      }
      await unwrap(tx)
        .update(supplierInvoices)
        .set({ status: 'pending_approval', updatedAt: input.now })
        .where(
          tenantWhere(
            tx,
            supplierInvoices.tenantId,
            inArray(supplierInvoices.id, ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
            eq(supplierInvoices.status, 'ready_to_post'),
          ),
        );
    }
    await unwrap(tx)
      .update(approvals)
      .set({ status: 'approved', executionError: null, updatedAt: input.now })
      .where(tenantWhere(tx, approvals.tenantId, eq(approvals.id, a.id)));
    await writeAudit(tx, {
      action: 'approval.retried',
      summary: `${input.user.name} retried “${a.title}”`,
      subjectType: 'approval',
      subjectId: a.id,
    });
    return { ok: true };
  });
}

/** Outbound messages already sent for an approval (the executor skips them on a retry). */
export async function sentMessages(scope: TenantDb, approvalId: string) {
  return unwrap(scope)
    .select()
    .from(outboundMessages)
    .where(
      tenantWhere(
        scope,
        outboundMessages.tenantId,
        eq(outboundMessages.approvalId, approvalId),
        eq(outboundMessages.status, 'sent'),
      ),
    );
}

export async function recordOutbound(
  scope: TenantDb,
  input: {
    approvalId: string;
    seq: number;
    channel: 'email' | 'whatsapp';
    adapter: string;
    externalId: string | null;
    messageId?: string | null;
    status: 'sent' | 'failed';
    error?: string | null;
    sentAt: Date | null;
  },
): Promise<void> {
  await unwrap(scope)
    .insert(outboundMessages)
    .values({ ...input, tenantId: scope.tenantId, error: input.error ?? null })
    .onConflictDoNothing();
}

/**
 * Pending quotes and chases that may have become urgent while waiting (02 §2.5.1, B90): each with when its
 * quote request arrived, or what its chased documents are needed by.
 */
export async function agingCandidates(scope: TenantDb) {
  const db = unwrap(scope);
  const quoteRows = await db
    .select({
      id: approvals.id,
      kind: approvals.kind,
      priority: approvals.priority,
      title: approvals.title,
      createdAt: approvals.createdAt,
      requestReceivedAt: messages.receivedAt,
    })
    .from(approvals)
    .leftJoin(
      quotes,
      and(
        eq(quotes.tenantId, approvals.tenantId),
        sql`${quotes.id}::text = ${approvals.payload}->>'quoteId'`,
      ),
    )
    .leftJoin(
      messages,
      and(eq(messages.tenantId, approvals.tenantId), eq(messages.id, quotes.requestMessageId)),
    )
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.status, 'pending'),
        eq(approvals.kind, 'send_quote'),
        ne(approvals.priority, 'urgent'),
      ),
    );
  const chaseRows = await db
    .select({
      id: approvals.id,
      kind: approvals.kind,
      priority: approvals.priority,
      title: approvals.title,
      payload: approvals.payload,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        eq(approvals.status, 'pending'),
        eq(approvals.kind, 'send_chase'),
        ne(approvals.priority, 'urgent'),
      ),
    );
  const requirementIds = (payload: Record<string, unknown>) =>
    [
      payload.requirementId,
      ...(Array.isArray(payload.alsoRequirementIds) ? payload.alsoRequirementIds : []),
    ].filter((i): i is string => typeof i === 'string' && z.uuid().safeParse(i).success);
  const ids = [...new Set(chaseRows.flatMap((r) => requirementIds(r.payload)))];
  const needs = ids.length
    ? await db
        .select({
          id: documentRequirements.id,
          dueAt: documentRequirements.dueAt,
          direction: shipments.direction,
          etd: shipments.etd,
          eta: shipments.eta,
        })
        .from(documentRequirements)
        .innerJoin(
          shipments,
          and(
            eq(shipments.tenantId, documentRequirements.tenantId),
            eq(shipments.id, documentRequirements.shipmentId),
          ),
        )
        .where(
          tenantWhere(
            scope,
            documentRequirements.tenantId,
            inArray(documentRequirements.id, ids),
            eq(documentRequirements.status, 'missing'),
            ne(shipments.stage, 'cancelled'),
          ),
        )
    : [];
  return {
    quotes: quoteRows.map((r) => ({ ...r, requestedAt: r.requestReceivedAt ?? r.createdAt })),
    chases: chaseRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      priority: r.priority,
      title: r.title,
      needs: needs.filter((n) => requirementIds(r.payload).includes(n.id)),
    })),
  };
}

/** Raises a still-pending approval's priority (never lowers it: the caller decides the rise). */
export async function raisePriority(
  scope: TenantDb,
  id: string,
  priority: ApprovalPriority,
  now: Date,
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(approvals)
    .set({ priority, updatedAt: now })
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.id, id), eq(approvals.status, 'pending')))
    .returning({ id: approvals.id });
  return rows.length > 0;
}
