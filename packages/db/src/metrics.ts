import { TASK_ACTIONS } from '@marsa/core/rules';
import { flagCategory, moneyAtStake, toBase, type FlagCategory } from '@marsa/core/invoices';
import type { BriefFigures } from '@marsa/core/brief';
import type { Rules } from '@marsa/core/rules';
import type { Catch } from '@marsa/core/home';
import { median, type Period } from '@marsa/core/metrics';
import { ACTIVE_STAGES } from '@marsa/core/shipments';
import { addDays, zonedTime } from '@marsa/core/time';
import type { PeriodMeasures } from '@marsa/core/reports';
import { SCHEDULED_ROLES, type CrewRoleKey } from '@marsa/core/crew';
import { businessDaysBetween, type BusinessCalendar } from '@marsa/core/sales';
import { and, count, desc, eq, gte, inArray, isNotNull, lt, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from './scope';
import {
  approvals,
  auditLog,
  checks,
  documents,
  jobEvents,
  organizations,
  quotes,
  shipmentEvents,
  shipments,
  supplierInvoices,
  tenantCrew,
} from './schema';

// Metric queries (02 §2.4): one definition each, used by Mission Control, the brief, reports and
// `seed:verify`. Periods are half-open [start, end) instants computed by @marsa/core/metrics.

const within = (column: Parameters<typeof gte>[0], period: Period) =>
  and(gte(column, period.start), lt(column, period.end));

/** Tasks handled: crew audit rows whose action is a task action (§2.8). */
export async function tasksHandled(scope: TenantDb, period: Period): Promise<number> {
  const rows = await unwrap(scope)
    .select({ n: count() })
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorType, 'crew'),
        inArray(auditLog.action, [...TASK_ACTIONS]),
        within(auditLog.createdAt, period),
      ),
    );
  return rows[0]?.n ?? 0;
}

/** Crew task rows per action in a period (Live's "emails read and linked"). */
export async function actionCounts(scope: TenantDb, period: Period): Promise<Map<string, number>> {
  const rows = await unwrap(scope)
    .select({ action: auditLog.action, n: count() })
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorType, 'crew'),
        inArray(auditLog.action, [...TASK_ACTIONS]),
        within(auditLog.createdAt, period),
      ),
    )
    .groupBy(auditLog.action);
  return new Map(rows.map((r) => [r.action, r.n]));
}

/** Tasks per crew member in a period (crew cards, reports). */
export async function tasksByCrew(scope: TenantDb, period: Period): Promise<Map<CrewRoleKey, number>> {
  const rows = await unwrap(scope)
    .select({ role: auditLog.actorRoleKey, n: count() })
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorType, 'crew'),
        inArray(auditLog.action, [...TASK_ACTIONS]),
        within(auditLog.createdAt, period),
      ),
    )
    .groupBy(auditLog.actorRoleKey);
  return new Map(rows.filter((r) => r.role).map((r) => [r.role!, r.n]));
}

/**
 * Crew members working (D12, B107): hired (enabled, mode not off) crew members with at least one task
 * today, in the tenant's local day. Scheduled crew (the Chief of Staff) are hired but never counted
 * as working: their one task a day is the brief, not ongoing work (B35).
 */
export async function crewWorking(
  scope: TenantDb,
  today: Period,
): Promise<{ hired: number; working: number; continuous: number }> {
  const hired = await unwrap(scope)
    .select({ role: tenantCrew.roleKey })
    .from(tenantCrew)
    .where(tenantWhere(scope, tenantCrew.tenantId, eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off')));
  if (hired.length === 0) return { hired: 0, working: 0, continuous: 0 };
  const tasks = await tasksByCrew(scope, today);
  const continuous = hired.filter((h) => !SCHEDULED_ROLES.includes(h.role));
  return {
    hired: hired.length,
    working: continuous.filter((h) => (tasks.get(h.role) ?? 0) > 0).length,
    continuous: continuous.length,
  };
}

/**
 * Hired crew members with a failed job in the last 30 minutes (02 §2.4 "{k} crew members need
 * attention"). Which crew member runs a job comes from the job registry, passed in by the caller.
 */
export async function crewNeedingAttention(
  scope: TenantDb,
  now: Date,
  crewOfJob: (jobName: string) => CrewRoleKey | null,
): Promise<CrewRoleKey[]> {
  const since = new Date(now.getTime() - 30 * 60_000);
  const [hired, failed] = await Promise.all([
    unwrap(scope)
      .select({ role: tenantCrew.roleKey })
      .from(tenantCrew)
      .where(
        tenantWhere(scope, tenantCrew.tenantId, eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off')),
      ),
    unwrap(scope)
      .selectDistinct({ jobName: jobEvents.jobName })
      .from(jobEvents)
      .where(
        tenantWhere(
          scope,
          jobEvents.tenantId,
          eq(jobEvents.status, 'failed'),
          gte(jobEvents.createdAt, since),
        ),
      ),
  ]);
  const roles = new Set(failed.map((f) => crewOfJob(f.jobName)).filter((r): r is CrewRoleKey => r !== null));
  return hired.map((h) => h.role).filter((r) => roles.has(r));
}

/** Statuses of an approval that a person approved (in any later state) or rejected (D15). */
const DECIDED = ['approved', 'executing', 'executed', 'failed', 'copied', 'rejected'] as const;

/**
 * Drafts approved without edits (D15): decided in the period with status executed or copied and no edit,
 * over all approvals decided in the period (approved in any state + rejected).
 */
export async function approvedWithoutEdits(
  scope: TenantDb,
  period: Period,
  crewRoleKey?: CrewRoleKey,
): Promise<{ unedited: number; decided: number; percent: number | null }> {
  const rows = await unwrap(scope)
    .select({
      decided: count(),
      unedited: sql<number>`count(*) filter (where ${approvals.status} in ('executed', 'copied') and not ${approvals.edited})::int`,
    })
    .from(approvals)
    .where(
      tenantWhere(
        scope,
        approvals.tenantId,
        inArray(approvals.status, [...DECIDED]),
        isNotNull(approvals.decidedAt),
        within(approvals.decidedAt, period),
        crewRoleKey ? eq(approvals.crewRoleKey, crewRoleKey) : undefined,
      ),
    );
  const decided = rows[0]?.decided ?? 0;
  const unedited = Number(rows[0]?.unedited ?? 0);
  return { unedited, decided, percent: decided > 0 ? Math.round((unedited / decided) * 100) : null };
}

export interface QuoteRequestStats {
  /** Requests received in the period (from an email or WhatsApp). */
  requests: number;
  /** Requests whose first reply was sent in the period (Home's "quote requests answered today"). */
  answered: number;
  /** Median first reply of quotes sent in the period, in seconds. */
  medianFirstReplySeconds: number | null;
  /** Requests of the period answered within 30 minutes. */
  answeredWithin30: number;
}

export async function quoteRequestStats(scope: TenantDb, period: Period): Promise<QuoteRequestStats> {
  const database = unwrap(scope);
  const fromRequest = or(isNotNull(quotes.requestMessageId), eq(quotes.sourceChannel, 'whatsapp'));
  const [counts] = await database
    .select({
      requests: count(),
      fast: sql<number>`count(*) filter (where ${quotes.sentAt} is not null and ${quotes.firstReplySeconds} <= 1800)::int`,
    })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, fromRequest, within(quotes.createdAt, period)));
  const sent = await database
    .select({ seconds: quotes.firstReplySeconds })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        fromRequest,
        isNotNull(quotes.firstReplySeconds),
        within(quotes.sentAt, period),
      ),
    );
  return {
    requests: counts?.requests ?? 0,
    answered: sent.length,
    medianFirstReplySeconds: median(sent.map((r) => r.seconds!)),
    answeredWithin30: Number(counts?.fast ?? 0),
  };
}

export interface CheckedStats {
  documents: number;
  invoices: number;
  /** Document cross-checks that failed or warned, created in the period. */
  mismatches: number;
  /** Money at stake on open invoice checks created in the period, AED minor units (D14). */
  moneyFlaggedMinor: number;
  /** Supplier invoices carrying that money. */
  moneyFlaggedInvoices: number;
  /** VAT amounts on open VAT/TRN checks created in the period (not part of money flagged). */
  vatAtRiskMinor: number;
}

const MONEY_CHECKS = ['invoice_arithmetic', 'invoice_vs_expected_cost', 'invoice_duplicate'] as const;
const VAT_CHECKS = ['invoice_vat', 'invoice_trn'] as const;

/**
 * "Checked today" (from 00:00 local, D11) with its mismatch and money-flagged chips. Money flagged counts
 * the checks still open (D14); `flagged: 'any'` counts every failed money check of the period, whatever
 * happened next (a brief or report looking back on a day, as the month figures do, B56).
 */
export async function checkedStats(
  scope: TenantDb,
  period: Period,
  opts: { flagged?: 'open' | 'any' } = {},
): Promise<CheckedStats> {
  const database = unwrap(scope);
  const [docs] = await database
    .select({ n: count() })
    .from(documents)
    .where(
      tenantWhere(
        scope,
        documents.tenantId,
        isNotNull(documents.extractedAt),
        within(documents.extractedAt, period),
      ),
    );
  const [invoices] = await database
    .select({ n: count() })
    .from(supplierInvoices)
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        isNotNull(supplierInvoices.checkedAt),
        within(supplierInvoices.checkedAt, period),
      ),
    );
  const [mismatches] = await database
    .select({ n: count() })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.kind, 'doc_crosscheck'),
        inArray(checks.result, ['fail', 'warn']),
        within(checks.createdAt, period),
      ),
    );
  const [money] = await database
    .select({
      minor: sql<string>`coalesce(sum((${checks.details}->>'amountAtStakeMinor')::bigint), 0)`,
      invoices: sql<number>`count(distinct ${checks.subjectId})::int`,
    })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'supplier_invoice'),
        inArray(checks.kind, [...MONEY_CHECKS]),
        opts.flagged === 'any' ? inArray(checks.result, ['fail', 'warn']) : eq(checks.status, 'open'),
        within(checks.createdAt, period),
      ),
    );
  const [vat] = await database
    .select({ minor: sql<string>`coalesce(sum((${checks.details}->>'vatAtRiskMinor')::bigint), 0)` })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'supplier_invoice'),
        inArray(checks.kind, [...VAT_CHECKS]),
        eq(checks.status, 'open'),
        within(checks.createdAt, period),
      ),
    );
  return {
    documents: docs?.n ?? 0,
    invoices: invoices?.n ?? 0,
    mismatches: mismatches?.n ?? 0,
    moneyFlaggedMinor: Number(money?.minor ?? 0),
    moneyFlaggedInvoices: Number(money?.invoices ?? 0),
    vatAtRiskMinor: Number(vat?.minor ?? 0),
  };
}

export interface InvoiceStats {
  /** Invoices checked in the period (exact re-sends included: they were read and checked too). */
  checked: number;
  /** Distinct suppliers of those invoices. */
  suppliers: number;
  /** Invoices posted to the accounting system in the period, whenever they were checked. */
  posted: number;
  /** Checked invoices with a failed check, by the check that names the problem. */
  flagged: number;
  flaggedByCategory: Record<FlagCategory, number>;
  /** D14: money at stake on those invoices' failed checks, whatever happened after (AED minor). */
  moneyFlaggedMinor: number;
  /** VAT amounts on failed VAT/TRN checks, counted apart. */
  vatAtRiskMinor: number;
}

/** The Invoices screen's period figures and the Accounts Payable Officer's "flagged this month". */
export async function invoiceStats(scope: TenantDb, period: Period): Promise<InvoiceStats> {
  const database = unwrap(scope);
  const [counts] = await database
    .select({
      checked: count(),
      suppliers: sql<number>`count(distinct ${supplierInvoices.supplierId})::int`,
    })
    .from(supplierInvoices)
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        isNotNull(supplierInvoices.checkedAt),
        within(supplierInvoices.checkedAt, period),
      ),
    );
  const [posted] = await database
    .select({ n: count() })
    .from(supplierInvoices)
    .where(
      tenantWhere(
        scope,
        supplierInvoices.tenantId,
        isNotNull(supplierInvoices.postedAt),
        within(supplierInvoices.postedAt, period),
      ),
    );
  const failed = await database
    .select({
      invoiceId: checks.subjectId,
      kind: checks.kind,
      result: checks.result,
      details: checks.details,
    })
    .from(checks)
    .innerJoin(
      supplierInvoices,
      and(eq(supplierInvoices.id, checks.subjectId), eq(supplierInvoices.tenantId, checks.tenantId)),
    )
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'supplier_invoice'),
        eq(checks.result, 'fail'),
        ne(checks.status, 'dismissed'),
        within(supplierInvoices.checkedAt, period),
      ),
    );
  const byInvoice = new Map<string, typeof failed>();
  for (const row of failed) byInvoice.set(row.invoiceId, [...(byInvoice.get(row.invoiceId) ?? []), row]);
  const flaggedByCategory: Record<FlagCategory, number> = { totals: 0, vat: 0, duplicate: 0, above_quote: 0 };
  for (const rows of byInvoice.values()) {
    const category = flagCategory(rows);
    if (category) flaggedByCategory[category]++;
  }
  const money = moneyAtStake(failed.map((r) => ({ result: 'fail' as const, details: r.details })));
  return {
    checked: counts?.checked ?? 0,
    suppliers: counts?.suppliers ?? 0,
    posted: posted?.n ?? 0,
    flagged: byInvoice.size,
    flaggedByCategory,
    moneyFlaggedMinor: money.flaggedMinor,
    vatAtRiskMinor: money.vatAtRiskMinor,
  };
}

/**
 * The morning brief's figures for its period (02 §3.5 step 1), from the same metric functions as Mission
 * Control: shipments that moved (a stage change), delivered, quote requests and the median first reply,
 * quotes won and their value in the base currency, documents and invoices checked, money flagged (D14).
 */
export async function briefFigures(
  scope: TenantDb,
  period: Period,
  fx: Rules['invoices']['fx'],
): Promise<BriefFigures> {
  const database = unwrap(scope);
  const [moves] = await database
    .select({
      moved: sql<number>`count(distinct ${shipmentEvents.shipmentId})::int`,
      delivered: sql<number>`count(distinct ${shipmentEvents.shipmentId}) filter (where ${shipmentEvents.toStage} = 'delivered')::int`,
    })
    .from(shipmentEvents)
    .where(
      tenantWhere(
        scope,
        shipmentEvents.tenantId,
        eq(shipmentEvents.kind, 'stage_changed'),
        within(shipmentEvents.occurredAt, period),
      ),
    );
  const won = await database
    .select({ options: quotes.options, selected: quotes.selectedOptionIndex, currency: quotes.currency })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, eq(quotes.status, 'won'), within(quotes.outcomeAt, period)));
  const wonValueMinor = won.reduce((sum, q) => {
    const option = q.options[q.selected ?? 0] ?? q.options[0];
    const total = typeof option?.totalMinor === 'number' ? option.totalMinor : 0;
    const currency = typeof option?.currency === 'string' ? option.currency : q.currency;
    return sum + toBase(total, currency, fx);
  }, 0);
  const [requests, checked] = await Promise.all([
    quoteRequestStats(scope, period),
    checkedStats(scope, period, { flagged: 'any' }),
  ]);
  return {
    shipmentsMoved: moves?.moved ?? 0,
    delivered: moves?.delivered ?? 0,
    quoteRequests: requests.requests,
    medianFirstReplySeconds: requests.medianFirstReplySeconds,
    quotesWon: won.length,
    wonValueMinor,
    checked: checked.documents + checked.invoices,
    flaggedMinor: checked.moneyFlaggedMinor,
    flaggedInvoices: checked.moneyFlaggedInvoices,
  };
}

/** Active shipments arriving in a period (the owner's "how many arrive tomorrow?"). */
export async function arrivalsBetween(scope: TenantDb, period: Period): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: count() })
    .from(shipments)
    .where(
      tenantWhere(
        scope,
        shipments.tenantId,
        inArray(shipments.stage, ACTIVE_STAGES),
        within(shipments.eta, period),
      ),
    );
  return row?.n ?? 0;
}

export interface ReportFigures {
  tasks: number;
  /** Tasks per local day of the period, in order ("Tasks per day", Mon–Sun on a weekly report). */
  perDay: Array<{ date: string; tasks: number }>;
  byCrew: Array<{ roleKey: CrewRoleKey; tasks: number }>;
  /** D14-style money caught before payment: failed invoice checks resolved as corrected or amended. */
  errorsCaughtMinor: number;
  measures: PeriodMeasures;
}

/** The results report's figures (02 §2.12), from the same audit rows and checks as Mission Control. */
export async function reportFigures(
  scope: TenantDb,
  period: Period,
  input: {
    timeZone: string;
    /** The Sales Coordinator's rule (02 §3.8): a quote is followed up after this many business days. */
    followUp: { afterBusinessDays: number; calendar: BusinessCalendar };
  },
): Promise<ReportFigures> {
  const database = unwrap(scope);
  const tz = input.timeZone;
  const taskWhere = tenantWhere(
    scope,
    auditLog.tenantId,
    eq(auditLog.actorType, 'crew'),
    inArray(auditLog.action, [...TASK_ACTIONS]),
    within(auditLog.createdAt, period),
  );
  const localDate = sql<string>`to_char(${auditLog.createdAt} at time zone ${tz}, 'YYYY-MM-DD')`;
  const [days, actions, crew] = await Promise.all([
    database
      .select({ date: localDate, n: count() })
      .from(auditLog)
      .where(taskWhere)
      .groupBy(sql`1`),
    database
      .select({ action: auditLog.action, n: count() })
      .from(auditLog)
      .where(taskWhere)
      .groupBy(auditLog.action),
    tasksByCrew(scope, period),
  ]);
  const [caught] = await database
    .select({ minor: sql<string>`coalesce(sum((${checks.details}->>'amountAtStakeMinor')::bigint), 0)` })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.subjectType, 'supplier_invoice'),
        eq(checks.result, 'fail'),
        inArray(checks.resolution, ['corrected_document', 'requested_amendment']),
        within(checks.resolvedAt, period),
      ),
    );
  const fromRequest = or(isNotNull(quotes.requestMessageId), eq(quotes.sourceChannel, 'whatsapp'));
  const sameDay = sql`to_char(${quotes.sentAt} at time zone ${tz}, 'YYYY-MM-DD') = to_char(coalesce(${quotes.requestReceivedAt}, ${quotes.createdAt}) at time zone ${tz}, 'YYYY-MM-DD')`;
  const [answered] = await database
    .select({
      requests: count(),
      sameDay: sql<number>`count(*) filter (where ${quotes.sentAt} is not null and ${sameDay})::int`,
    })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, fromRequest, within(quotes.createdAt, period)));
  // Quotes sent in the period that went the follow-up wait without an answer, and how many of them were
  // followed up. Business days, as the Sales Coordinator counts them: a quote sent on Friday and won on
  // Monday was never due a follow-up.
  const sent = await database
    .select({ sentAt: quotes.sentAt, outcomeAt: quotes.outcomeAt, followups: quotes.followupCount })
    .from(quotes)
    .where(tenantWhere(scope, quotes.tenantId, isNotNull(quotes.sentAt), within(quotes.sentAt, period)));
  const { afterBusinessDays: wait, calendar } = input.followUp;
  const lastMoment = new Date(period.end.getTime() - 1);
  const eligible = sent.filter(
    (q) =>
      businessDaysBetween(q.sentAt!, lastMoment, calendar) >= wait &&
      (q.outcomeAt === null || businessDaysBetween(q.sentAt!, q.outcomeAt, calendar) > wait),
  );
  const followed = { eligible: eligible.length, followed: eligible.filter((q) => q.followups >= 1).length };
  const [docErrors] = await database
    .select({ n: count() })
    .from(checks)
    .where(
      tenantWhere(
        scope,
        checks.tenantId,
        eq(checks.kind, 'doc_crosscheck'),
        eq(checks.result, 'fail'),
        within(checks.createdAt, period),
      ),
    );
  const [invoices] = await database
    .select({ received: count(), checked: sql<number>`count(${supplierInvoices.checkedAt})::int` })
    .from(supplierInvoices)
    .where(tenantWhere(scope, supplierInvoices.tenantId, within(supplierInvoices.receivedAt, period)));
  const requests = await quoteRequestStats(scope, period);
  const ratio = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
  return {
    tasks: actions.reduce((s, a) => s + a.n, 0),
    perDay: days.map((d) => ({ date: d.date, tasks: d.n })).sort((a, b) => a.date.localeCompare(b.date)),
    byCrew: [...crew.entries()]
      .map(([roleKey, tasks]) => ({ roleKey, tasks }))
      .sort((a, b) => b.tasks - a.tasks),
    errorsCaughtMinor: Number(caught?.minor ?? 0),
    measures: {
      medianFirstReplySeconds: requests.medianFirstReplySeconds,
      answeredSameDayPercent: ratio(answered?.sameDay ?? 0, answered?.requests ?? 0),
      followedUpPercent: ratio(followed.followed, followed.eligible),
      documentErrorsCaught: docErrors?.n ?? 0,
      invoicesCheckedPercent: ratio(invoices?.checked ?? 0, invoices?.received ?? 0),
    },
  };
}

export interface ActivityEntry {
  id: string;
  roleKey: CrewRoleKey | null;
  summary: string;
  context: string | null;
  at: Date;
}

/** Live crew activity: the latest crew entries marked for the feed (B32), newest first. */
export async function latestCrewActivity(
  scope: TenantDb,
  limit = 6,
  before?: Date,
): Promise<ActivityEntry[]> {
  const rows = await unwrap(scope)
    .select({
      id: auditLog.id,
      roleKey: auditLog.actorRoleKey,
      summary: auditLog.summary,
      details: auditLog.details,
      at: auditLog.createdAt,
    })
    .from(auditLog)
    .where(
      tenantWhere(
        scope,
        auditLog.tenantId,
        eq(auditLog.actorType, 'crew'),
        eq(auditLog.feed, true),
        before ? lte(auditLog.createdAt, before) : undefined,
      ),
    )
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    roleKey: r.roleKey,
    summary: r.summary,
    context: typeof r.details.context === 'string' ? r.details.context : null,
    at: r.at,
  }));
}

/**
 * One day's figures kept for history (`metrics.rollup`, 09 §1.4 metric snapshots): tasks, checks and
 * quote requests of the local day `date` (YYYY-MM-DD).
 */
export async function dailySnapshot(
  scope: TenantDb,
  date: string,
  timeZone: string,
): Promise<Record<string, number>> {
  const day = {
    start: zonedTime(date, '00:00', timeZone),
    end: zonedTime(addDays(date, 1), '00:00', timeZone),
  };
  const [tasks, checked, quoteStats] = await Promise.all([
    tasksHandled(scope, day),
    checkedStats(scope, day),
    quoteRequestStats(scope, day),
  ]);
  return {
    tasks,
    documents: checked.documents,
    invoices: checked.invoices,
    mismatches: checked.mismatches,
    moneyFlaggedMinor: checked.moneyFlaggedMinor,
    quoteRequests: quoteStats.requests,
    medianFirstReplySeconds: quoteStats.medianFirstReplySeconds ?? -1,
  };
}

const ISSUE_WORDS: Record<string, string> = {
  invoice_arithmetic: 'total doesn’t match its lines',
  invoice_duplicate: 'possible duplicate',
  invoice_vs_expected_cost: 'above the quoted cost',
};

/**
 * Money protected (FEATURES-WOW §7), item by item: money checks that failed on supplier invoices (the
 * amount at stake code computed, linked to the invoice) and real costs found not billed to customers
 * (the Cost Controller's bill_unbilled_cost drafts, linked to the shipment, unless rejected). Amounts are
 * in the tenant's base currency, as stored. Free-time fees are not counted: a fee avoided is not a
 * measured amount (B176).
 */
export async function moneyCatches(scope: TenantDb, period: Period): Promise<Catch[]> {
  const database = unwrap(scope);
  const [overcharges, unbilled] = await Promise.all([
    database
      .select({
        id: supplierInvoices.id,
        number: supplierInvoices.invoiceNumber,
        invoiceStatus: supplierInvoices.status,
        supplier: organizations.name,
        message: checks.message,
        kind: checks.kind,
        amount: sql<string>`(${checks.details}->>'amountAtStakeMinor')::bigint`,
        at: checks.createdAt,
      })
      .from(checks)
      .innerJoin(
        supplierInvoices,
        and(eq(supplierInvoices.tenantId, checks.tenantId), eq(supplierInvoices.id, checks.subjectId)),
      )
      .leftJoin(
        organizations,
        and(
          eq(organizations.tenantId, supplierInvoices.tenantId),
          eq(organizations.id, supplierInvoices.supplierId),
        ),
      )
      .where(
        tenantWhere(
          scope,
          checks.tenantId,
          eq(checks.subjectType, 'supplier_invoice'),
          inArray(checks.kind, [...MONEY_CHECKS]),
          eq(checks.result, 'fail'),
          sql`(${checks.details}->>'amountAtStakeMinor')::bigint > 0`,
          within(checks.createdAt, period),
        ),
      ),
    database
      .select({
        id: approvals.id,
        amount: approvals.amountMinor,
        at: approvals.createdAt,
        payload: approvals.payload,
        status: approvals.status,
        title: approvals.title,
        ref: shipments.ref,
      })
      .from(approvals)
      .leftJoin(
        shipments,
        and(eq(shipments.tenantId, approvals.tenantId), eq(shipments.id, approvals.shipmentId)),
      )
      .where(
        tenantWhere(
          scope,
          approvals.tenantId,
          eq(approvals.kind, 'bill_unbilled_cost'),
          notInArray(approvals.status, ['rejected', 'cancelled']),
          within(approvals.createdAt, period),
        ),
      ),
  ]);
  return [
    ...overcharges.map((r): Catch => ({
      kind: 'overcharge',
      amountMinor: Number(r.amount),
      at: r.at,
      href: `/app/invoices/${r.id}`,
      source: `invoice:${r.id}`,
      caption: `Accounts Payable Officer flagged ${r.number ?? 'an invoice'} · ${r.supplier ?? ISSUE_WORDS[r.kind] ?? 'an overcharge'}`,
    })),
    ...unbilled
      .filter((r) => r.amount !== null && r.amount > 0)
      .map((r): Catch => ({
        kind: 'unbilled',
        amountMinor: Number(r.amount),
        at: r.at,
        href: r.ref ? `/app/shipments/${r.ref}` : '/app/approvals',
        source: `approval:${r.id}`,
        caption: `Cost Controller found ${String((r.payload as { description?: unknown }).description ?? 'a cost').toLowerCase()} not billed${r.ref ? ` on ${r.ref}` : ''}`,
      })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Quotes won or lost in a period with their first reply time (Results: win rate by reply speed). */
export async function decidedQuotes(
  scope: TenantDb,
  period: Period,
): Promise<Array<{ id: string; firstReplySeconds: number | null; outcome: 'won' | 'lost' }>> {
  const rows = await unwrap(scope)
    .select({ id: quotes.id, firstReplySeconds: quotes.firstReplySeconds, status: quotes.status })
    .from(quotes)
    .where(
      tenantWhere(
        scope,
        quotes.tenantId,
        inArray(quotes.status, ['won', 'lost']),
        isNotNull(quotes.outcomeAt),
        within(quotes.outcomeAt, period),
      ),
    );
  return rows.map((r) => ({
    id: r.id,
    firstReplySeconds: r.firstReplySeconds,
    outcome: r.status === 'won' ? 'won' : 'lost',
  }));
}
