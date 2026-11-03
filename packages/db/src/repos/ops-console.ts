import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AiErrorKind, AuditActorType, ErrorGroupStatus } from '@marsa/core/enums';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { CrewRoleKey, Package } from '@marsa/core/crew';
import { unwrap, type OperatorDb } from '../scope';
import {
  aiCalls,
  approvals,
  auditLog,
  briefs,
  connections,
  customerInvoices,
  documents,
  errorEvents,
  errorGroups,
  jobEvents,
  mailboxes,
  messages,
  quotes,
  requestLog,
  schedules,
  shipments,
  supplierInvoices,
  tenantCrew,
  tenants,
  users,
  workerHeartbeats,
} from '../schema';

// The operator console's reads (07 §4): explicitly cross-tenant, OperatorDb only. Every list takes an
// optional tenant filter and pages with a (created_at, id) cursor, newest first.

// ---------- Paging ----------

export interface Page<T> {
  rows: T[];
  nextCursor: string | null;
}

/** "<iso>|<id>" in base64url; anything else is ignored (first page). */
export function decodeCursor(cursor: string | null | undefined): { at: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(iso ?? '');
    if (Number.isNaN(at.getTime()) || !id || !/^[\w-]{1,64}$/.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');
}

type CursorColumns = { createdAt: AnyPgColumn; id: AnyPgColumn };

/**
 * Lists order and page on created_at truncated to milliseconds: the cursor carries a JS Date
 * (milliseconds), and rows written in one transaction share a microsecond timestamp that a millisecond
 * cursor could not tell apart (M3 review).
 */
const ms = (column: AnyPgColumn) => sql`date_trunc('milliseconds', ${column})`;

function before(table: CursorColumns, cursor: string | null | undefined): SQL | undefined {
  const c = decodeCursor(cursor);
  if (!c) return undefined;
  return sql`(${ms(table.createdAt)} < ${c.at} or (${ms(table.createdAt)} = ${c.at} and ${table.id} < ${c.id}))`;
}

const newestFirst = (table: CursorColumns) => [sql`${ms(table.createdAt)} desc`, desc(table.id)];

function page<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): Page<T> {
  const more = rows.length > limit;
  const kept = more ? rows.slice(0, limit) : rows;
  const last = kept.at(-1);
  return { rows: kept, nextCursor: more && last ? encodeCursor(last.createdAt, last.id) : null };
}

const likeEscape = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

// ---------- Overview (07 §4.1) ----------

export interface TenantOverviewRow {
  id: string;
  name: string;
  slug: string;
  isDemo: boolean;
  package: Package;
  timezone: string;
  settings: Record<string, unknown>;
  aiConfig: Record<string, unknown>;
  failedJobs24h: number;
  topFailedJob: string | null;
  ai15m: { calls: number; errors: number };
  ai24h: { calls: number; errors: number };
  spendMonthUsd: number;
  spendTodayUsd: number;
  /** Crew members on (enabled, not off). */
  crewHired: number;
  pendingApprovals: number;
  oldestPendingAt: Date | null;
  needsReview: { messages: number; documents: number };
  activeMailboxes: number;
  lastMailSyncAt: Date | null;
  lastBriefSentAt: Date | null;
  briefSchedule: { cron: string; timezone: string } | null;
  connections: Array<{ kind: string; status: string; displayName: string; lastError: string | null }>;
  queue: { depth: number; oldestAt: Date | null };
}

type ByTenant<T> = Map<string | null, T>;

function byTenant<T extends { tenantId: string | null }>(rows: T[]): ByTenant<T> {
  return new Map(rows.map((r) => [r.tenantId, r]));
}

/** Whether pg-boss has created its schema (the worker creates it on first start). */
async function queueTableExists(op: OperatorDb): Promise<boolean> {
  const result = await unwrap(op).execute<{ exists: boolean }>(
    sql`select to_regclass('pgboss.job') is not null as exists`,
  );
  return result.rows[0]?.exists === true;
}

export async function queueByTenant(
  op: OperatorDb,
): Promise<Map<string | null, { depth: number; oldestAt: Date | null }>> {
  if (!(await queueTableExists(op))) return new Map();
  const result = await unwrap(op).execute<{ tenant_id: string | null; depth: number; oldest: Date | null }>(
    // Due jobs only, aged from when they became due: delayed and backing-off jobs are not a backlog.
    sql`select data->>'tenantId' as tenant_id, count(*)::int as depth,
          min(greatest(created_on, start_after)) as oldest
        from pgboss.job where state in ('created', 'retry') and start_after <= now() group by 1`,
  );
  return new Map(
    result.rows.map((r) => [r.tenant_id, { depth: r.depth, oldestAt: r.oldest ? new Date(r.oldest) : null }]),
  );
}

/** `todayStart`: the start of the operator's day (the console's zone), for today's AI spend. */
export async function overview(op: OperatorDb, now: Date, todayStart?: Date): Promise<TenantOverviewRow[]> {
  const db = unwrap(op);
  const day = new Date(now.getTime() - 86_400_000);
  const quarter = new Date(now.getTime() - 15 * 60_000);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const dayStart =
    todayStart ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [
    tenantRows,
    failed,
    ai,
    spend,
    pending,
    reviewMessages,
    reviewDocuments,
    boxes,
    syncs,
    briefRows,
    scheduleRows,
    connectionRows,
    queue,
    crew,
  ] = await Promise.all([
    db
      .select({
        id: tenants.id,
        name: tenants.name,
        slug: tenants.slug,
        isDemo: tenants.isDemo,
        package: tenants.package,
        timezone: tenants.timezone,
        settings: tenants.settings,
        aiConfig: tenants.aiConfig,
      })
      .from(tenants)
      .orderBy(asc(tenants.name)),
    db
      .select({
        tenantId: jobEvents.tenantId,
        count: sql<number>`count(*)::int`,
        top: sql<string | null>`mode() within group (order by ${jobEvents.jobName})`,
      })
      .from(jobEvents)
      .where(and(eq(jobEvents.status, 'failed'), gte(jobEvents.createdAt, day)))
      .groupBy(jobEvents.tenantId),
    db
      .select({
        tenantId: aiCalls.tenantId,
        calls24h: sql<number>`count(*)::int`,
        errors24h: sql<number>`count(*) filter (where ${aiCalls.errorKind} is not null and ${aiCalls.errorKind} <> 'budget_hold')::int`,
        calls15m: sql<number>`count(*) filter (where ${aiCalls.createdAt} >= ${quarter})::int`,
        errors15m: sql<number>`count(*) filter (where ${aiCalls.createdAt} >= ${quarter} and ${aiCalls.errorKind} is not null and ${aiCalls.errorKind} <> 'budget_hold')::int`,
      })
      .from(aiCalls)
      .where(gte(aiCalls.createdAt, day))
      .groupBy(aiCalls.tenantId),
    db
      .select({
        tenantId: aiCalls.tenantId,
        usd: sql<string>`coalesce(sum(${aiCalls.costUsd}) filter (where ${aiCalls.createdAt} >= ${monthStart}), 0)`,
        today: sql<string>`coalesce(sum(${aiCalls.costUsd}) filter (where ${aiCalls.createdAt} >= ${dayStart}), 0)`,
      })
      .from(aiCalls)
      // The operator's day can start before the UTC month does (the 1st, before 04:00 in Dubai).
      .where(gte(aiCalls.createdAt, monthStart < dayStart ? monthStart : dayStart))
      .groupBy(aiCalls.tenantId),
    db
      .select({
        tenantId: approvals.tenantId,
        count: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${approvals.createdAt})`,
      })
      .from(approvals)
      .where(eq(approvals.status, 'pending'))
      .groupBy(approvals.tenantId),
    db
      .select({ tenantId: messages.tenantId, count: sql<number>`count(*)::int` })
      .from(messages)
      .where(eq(messages.status, 'needs_review'))
      .groupBy(messages.tenantId),
    db
      .select({ tenantId: documents.tenantId, count: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.status, 'needs_review'))
      .groupBy(documents.tenantId),
    // Only mailboxes mail.sync reads count, as in the alert check: the demo tenant's demo_email
    // mailboxes are never synced live, so counting them showed the demo as "Mail sync late".
    db
      .select({ tenantId: mailboxes.tenantId, count: sql<number>`count(*)::int` })
      .from(mailboxes)
      .innerJoin(connections, eq(connections.id, mailboxes.connectionId))
      .where(and(eq(mailboxes.isActive, true), inArray(connections.kind, ['outlook', 'gmail'])))
      .groupBy(mailboxes.tenantId),
    db
      .select({ tenantId: jobEvents.tenantId, at: sql<Date | null>`max(${jobEvents.createdAt})` })
      .from(jobEvents)
      .where(and(eq(jobEvents.jobName, 'mail.sync'), eq(jobEvents.status, 'succeeded')))
      .groupBy(jobEvents.tenantId),
    db
      .select({ tenantId: briefs.tenantId, at: sql<Date | null>`max(${briefs.sentAt})` })
      .from(briefs)
      .groupBy(briefs.tenantId),
    db
      .select({ tenantId: schedules.tenantId, cron: schedules.cron, timezone: schedules.timezone })
      .from(schedules)
      .where(and(eq(schedules.jobKey, 'brief.compose_and_send'), eq(schedules.enabled, true))),
    db
      .select({
        tenantId: connections.tenantId,
        kind: connections.kind,
        status: connections.status,
        displayName: connections.displayName,
        lastError: connections.lastError,
        lastSyncAt: connections.lastSyncAt,
      })
      .from(connections)
      .orderBy(asc(connections.kind)),
    queueByTenant(op),
    db
      .select({ tenantId: tenantCrew.tenantId, count: sql<number>`count(*)::int` })
      .from(tenantCrew)
      .where(and(eq(tenantCrew.enabled, true), ne(tenantCrew.mode, 'off')))
      .groupBy(tenantCrew.tenantId),
  ]);
  const f = byTenant(failed);
  const a = byTenant(ai);
  const s = byTenant(spend);
  const p = byTenant(pending);
  const rm = byTenant(reviewMessages);
  const rd = byTenant(reviewDocuments);
  const mb = byTenant(boxes);
  const sy = byTenant(syncs);
  const br = byTenant(briefRows);
  const sc = byTenant(scheduleRows);
  const cr = byTenant(crew);
  const date = (value: Date | string | null | undefined) => (value ? new Date(value) : null);
  const latest = (...dates: Array<Date | null>) =>
    dates.reduce<Date | null>((max, d) => (d && (!max || d > max) ? d : max), null);
  return tenantRows.map((t) => ({
    ...t,
    failedJobs24h: f.get(t.id)?.count ?? 0,
    topFailedJob: f.get(t.id)?.top ?? null,
    ai15m: { calls: a.get(t.id)?.calls15m ?? 0, errors: a.get(t.id)?.errors15m ?? 0 },
    ai24h: { calls: a.get(t.id)?.calls24h ?? 0, errors: a.get(t.id)?.errors24h ?? 0 },
    spendMonthUsd: Number(s.get(t.id)?.usd ?? 0),
    spendTodayUsd: Number(s.get(t.id)?.today ?? 0),
    crewHired: cr.get(t.id)?.count ?? 0,
    pendingApprovals: p.get(t.id)?.count ?? 0,
    oldestPendingAt: date(p.get(t.id)?.oldest),
    needsReview: { messages: rm.get(t.id)?.count ?? 0, documents: rd.get(t.id)?.count ?? 0 },
    activeMailboxes: mb.get(t.id)?.count ?? 0,
    // The sync job's last success, or the mail connection's own last sync when it is newer.
    lastMailSyncAt: latest(
      date(sy.get(t.id)?.at),
      ...connectionRows
        .filter(
          (c) =>
            c.tenantId === t.id && (c.kind === 'outlook' || c.kind === 'gmail' || c.kind === 'demo_email'),
        )
        .map((c) => date(c.lastSyncAt)),
    ),
    lastBriefSentAt: date(br.get(t.id)?.at),
    briefSchedule: sc.get(t.id) ? { cron: sc.get(t.id)!.cron, timezone: sc.get(t.id)!.timezone } : null,
    connections: connectionRows.filter((c) => c.tenantId === t.id).map(({ tenantId: _t, ...c }) => c),
    queue: queue.get(t.id) ?? { depth: 0, oldestAt: null },
  }));
}

export interface ProblemRow {
  kind: 'job' | 'ai' | 'error' | 'execution';
  createdAt: Date;
  tenantId: string | null;
  tenantName: string | null;
  traceId: string | null;
  title: string;
  detail: string | null;
}

/** Failed jobs, AI errors, recorded errors and failed executions, newest first (07 §4.1). */
export async function recentProblems(
  op: OperatorDb,
  options: { tenantId?: string | null; limit?: number } = {},
): Promise<ProblemRow[]> {
  const limit = Math.min(options.limit ?? 50, 200);
  const tenantFilter = (column: SQL) => (options.tenantId ? sql`and ${column} = ${options.tenantId}` : sql``);
  const result = await unwrap(op).execute<{
    kind: ProblemRow['kind'];
    created_at: Date;
    tenant_id: string | null;
    tenant_name: string | null;
    trace_id: string | null;
    title: string;
    detail: string | null;
  }>(sql`
    select p.*, t.name as tenant_name from (
      (select 'job' as kind, created_at, tenant_id, trace_id, job_name as title, error as detail
         from job_events where status = 'failed' ${tenantFilter(sql`tenant_id`)}
         order by created_at desc limit ${limit})
      union all
      (select 'ai', created_at, tenant_id, trace_id, prompt_key || ' v' || prompt_version,
              error_kind || coalesce(': ' || error_message, '')
         from ai_calls where error_kind is not null and error_kind <> 'budget_hold' ${tenantFilter(sql`tenant_id`)}
         order by created_at desc limit ${limit})
      union all
      (select 'error', created_at, tenant_id, trace_id, kind, message
         from error_events where true ${tenantFilter(sql`tenant_id`)}
         order by created_at desc limit ${limit})
      union all
      (select 'execution', updated_at, tenant_id, trace_id, title, execution_error
         from approvals where execution_error is not null ${tenantFilter(sql`tenant_id`)}
         order by updated_at desc limit ${limit})
    ) p left join tenants t on t.id = p.tenant_id
    order by p.created_at desc limit ${limit}`);
  return result.rows.map((r) => ({
    kind: r.kind,
    createdAt: new Date(r.created_at),
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    traceId: r.trace_id,
    title: r.title,
    detail: r.detail,
  }));
}

export async function listHeartbeats(op: OperatorDb) {
  return unwrap(op).select().from(workerHeartbeats).orderBy(desc(workerHeartbeats.lastBeatAt)).limit(20);
}

// ---------- AI calls (07 §4.3) ----------

export interface AiCallFilter {
  tenantId?: string | null;
  crewRoleKey?: CrewRoleKey | null;
  promptKey?: string | null;
  promptVersion?: number | null;
  model?: string | null;
  /** A kind, or 'any' for every failed call. */
  errorKind?: AiErrorKind | 'any' | null;
  schemaInvalidOnly?: boolean;
  minLatencyMs?: number | null;
  minCostUsd?: number | null;
  from?: Date | null;
  to?: Date | null;
  subjectType?: string | null;
  /** Free text in the raw output. */
  text?: string | null;
}

function aiWhere(filter: AiCallFilter): SQL | undefined {
  return and(
    filter.tenantId ? eq(aiCalls.tenantId, filter.tenantId) : undefined,
    filter.crewRoleKey ? eq(aiCalls.crewRoleKey, filter.crewRoleKey) : undefined,
    filter.promptKey ? eq(aiCalls.promptKey, filter.promptKey) : undefined,
    filter.promptVersion ? eq(aiCalls.promptVersion, filter.promptVersion) : undefined,
    filter.model ? eq(aiCalls.model, filter.model) : undefined,
    filter.errorKind === 'any'
      ? isNotNull(aiCalls.errorKind)
      : filter.errorKind
        ? eq(aiCalls.errorKind, filter.errorKind)
        : undefined,
    filter.schemaInvalidOnly ? eq(aiCalls.schemaValid, false) : undefined,
    filter.minLatencyMs ? gte(aiCalls.latencyMs, filter.minLatencyMs) : undefined,
    filter.minCostUsd ? gte(aiCalls.costUsd, filter.minCostUsd) : undefined,
    filter.from ? gte(aiCalls.createdAt, filter.from) : undefined,
    filter.to ? lt(aiCalls.createdAt, filter.to) : undefined,
    filter.subjectType ? eq(aiCalls.subjectType, filter.subjectType) : undefined,
    filter.text ? ilike(aiCalls.outputRaw, `%${likeEscape(filter.text)}%`) : undefined,
  );
}

const aiListColumns = {
  id: aiCalls.id,
  createdAt: aiCalls.createdAt,
  tenantId: aiCalls.tenantId,
  tenantName: tenants.name,
  crewRoleKey: aiCalls.crewRoleKey,
  promptKey: aiCalls.promptKey,
  promptVersion: aiCalls.promptVersion,
  provider: aiCalls.provider,
  model: aiCalls.model,
  tier: aiCalls.tier,
  latencyMs: aiCalls.latencyMs,
  tokensIn: aiCalls.tokensIn,
  tokensOut: aiCalls.tokensOut,
  costUsd: aiCalls.costUsd,
  schemaValid: aiCalls.schemaValid,
  repairAttempted: aiCalls.repairAttempted,
  errorKind: aiCalls.errorKind,
  attempt: aiCalls.attempt,
  subjectType: aiCalls.subjectType,
  subjectId: aiCalls.subjectId,
  traceId: aiCalls.traceId,
  replayOfId: aiCalls.replayOfId,
  pinned: aiCalls.pinned,
};

export async function listAiCalls(
  op: OperatorDb,
  filter: AiCallFilter,
  options: { cursor?: string | null; limit?: number } = {},
) {
  const limit = Math.min(options.limit ?? 50, 200);
  const rows = await unwrap(op)
    .select(aiListColumns)
    .from(aiCalls)
    .leftJoin(tenants, eq(tenants.id, aiCalls.tenantId))
    .where(and(aiWhere(filter), before(aiCalls, options.cursor)))
    .orderBy(...newestFirst(aiCalls))
    .limit(limit + 1);
  return page(rows, limit);
}

export interface AiAggregates {
  count: number;
  errors: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  totalCostUsd: number;
}

export async function aiCallAggregates(op: OperatorDb, filter: AiCallFilter): Promise<AiAggregates> {
  const [row] = await unwrap(op)
    .select({
      count: sql<number>`count(*)::int`,
      errors: sql<number>`count(*) filter (where ${aiCalls.errorKind} is not null)::int`,
      p50: sql<number | null>`percentile_cont(0.5) within group (order by ${aiCalls.latencyMs})`,
      p95: sql<number | null>`percentile_cont(0.95) within group (order by ${aiCalls.latencyMs})`,
      cost: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)`,
    })
    .from(aiCalls)
    .where(aiWhere(filter));
  return {
    count: row?.count ?? 0,
    errors: row?.errors ?? 0,
    p50LatencyMs: row?.p50 === null || row?.p50 === undefined ? null : Math.round(Number(row.p50)),
    p95LatencyMs: row?.p95 === null || row?.p95 === undefined ? null : Math.round(Number(row.p95)),
    totalCostUsd: Number(row?.cost ?? 0),
  };
}

/** Values for the explorer's filter menus. */
export async function aiCallFacets(op: OperatorDb) {
  const db = unwrap(op);
  const [prompts, models, roles] = await Promise.all([
    db.selectDistinct({ value: aiCalls.promptKey }).from(aiCalls).orderBy(asc(aiCalls.promptKey)),
    db.selectDistinct({ value: aiCalls.model }).from(aiCalls).orderBy(asc(aiCalls.model)),
    db
      .selectDistinct({ value: aiCalls.crewRoleKey })
      .from(aiCalls)
      .where(isNotNull(aiCalls.crewRoleKey))
      .orderBy(asc(aiCalls.crewRoleKey)),
  ]);
  return {
    promptKeys: prompts.map((r) => r.value),
    models: models.map((r) => r.value),
    crewRoles: roles.map((r) => r.value).filter((v): v is CrewRoleKey => v !== null),
  };
}

export async function getAiCallForOps(op: OperatorDb, id: string) {
  const [row] = await unwrap(op)
    .select({ call: aiCalls, tenantName: tenants.name })
    .from(aiCalls)
    .leftJoin(tenants, eq(tenants.id, aiCalls.tenantId))
    .where(eq(aiCalls.id, id))
    .limit(1);
  return row ? { ...row.call, tenantName: row.tenantName } : null;
}

/** Earlier replays of a call, newest first. */
export async function replaysOf(op: OperatorDb, id: string) {
  return unwrap(op)
    .select(aiListColumns)
    .from(aiCalls)
    .leftJoin(tenants, eq(tenants.id, aiCalls.tenantId))
    .where(eq(aiCalls.replayOfId, id))
    .orderBy(desc(aiCalls.createdAt))
    .limit(20);
}

/** Pins (or unpins) every AI call of a trace so retention keeps its inputs (07 §3.2). */
export async function setTracePinned(op: OperatorDb, traceId: string, pinned: boolean): Promise<number> {
  const rows = await unwrap(op)
    .update(aiCalls)
    .set({ pinned })
    .where(eq(aiCalls.traceId, traceId))
    .returning({ id: aiCalls.id });
  return rows.length;
}

// ---------- Trace view (07 §4.2) ----------

export async function traceRecords(op: OperatorDb, traceId: string) {
  const db = unwrap(op);
  const [requests, jobs, calls, audit, errors, approvalRows, children, queued] = await Promise.all([
    db
      .select({
        id: requestLog.id,
        createdAt: requestLog.createdAt,
        method: requestLog.method,
        path: requestLog.path,
        status: requestLog.status,
        durationMs: requestLog.durationMs,
        tenantId: requestLog.tenantId,
        userId: requestLog.userId,
        userName: users.name,
      })
      .from(requestLog)
      .leftJoin(users, eq(users.id, requestLog.userId))
      .where(eq(requestLog.traceId, traceId))
      .orderBy(asc(requestLog.createdAt)),
    db.select().from(jobEvents).where(eq(jobEvents.traceId, traceId)).orderBy(asc(jobEvents.createdAt)),
    db
      .select(aiListColumns)
      .from(aiCalls)
      .leftJoin(tenants, eq(tenants.id, aiCalls.tenantId))
      .where(eq(aiCalls.traceId, traceId))
      .orderBy(asc(aiCalls.createdAt)),
    db
      .select({
        id: auditLog.id,
        createdAt: auditLog.createdAt,
        tenantId: auditLog.tenantId,
        actorType: auditLog.actorType,
        actorName: users.name,
        actorRoleKey: auditLog.actorRoleKey,
        action: auditLog.action,
        summary: auditLog.summary,
        subjectType: auditLog.subjectType,
        subjectId: auditLog.subjectId,
        details: auditLog.details,
        ip: auditLog.ip,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(eq(auditLog.traceId, traceId))
      .orderBy(asc(auditLog.createdAt)),
    db.select().from(errorEvents).where(eq(errorEvents.traceId, traceId)).orderBy(asc(errorEvents.createdAt)),
    db
      .select({
        id: approvals.id,
        createdAt: approvals.createdAt,
        title: approvals.title,
        status: approvals.status,
        kind: approvals.kind,
        executionError: approvals.executionError,
      })
      .from(approvals)
      .where(eq(approvals.traceId, traceId))
      .orderBy(asc(approvals.createdAt)),
    // Traces started from this one (re-runs, decisions on what it drafted).
    db
      .selectDistinct({ traceId: auditLog.traceId })
      .from(auditLog)
      .where(sql`${auditLog.details}->>'causedByTraceId' = ${traceId}`)
      .limit(20),
    queuedJobsOfTrace(op, traceId),
  ]);
  const causedBy =
    audit.map((a) => a.details.causedByTraceId).find((v): v is string => typeof v === 'string') ??
    queued.map((j) => j.data.causedByTraceId).find((v): v is string => typeof v === 'string') ??
    null;
  const tenantIds = new Set(
    [...requests, ...jobs, ...calls, ...audit, ...errors].map((r) => r.tenantId).filter(Boolean),
  );
  return {
    requests,
    jobs,
    aiCalls: calls,
    audit,
    errors,
    approvals: approvalRows,
    queued,
    causedBy,
    children: children.map((c) => c.traceId).filter((t) => t !== traceId),
    tenantIds: [...tenantIds] as string[],
  };
}

export interface QueueJob {
  id: string;
  name: string;
  state: string;
  data: Record<string, unknown>;
  output: unknown;
  retryCount: number;
  retryLimit: number;
  createdOn: Date;
  startedOn: Date | null;
  completedOn: Date | null;
  startAfter: Date;
}

type QueueRow = {
  id: string;
  name: string;
  state: string;
  data: Record<string, unknown> | null;
  output: unknown;
  retry_count: number;
  retry_limit: number;
  created_on: Date;
  started_on: Date | null;
  completed_on: Date | null;
  start_after: Date;
};

function toQueueJob(r: QueueRow): QueueJob {
  return {
    id: r.id,
    name: r.name,
    state: r.state,
    data: r.data ?? {},
    output: r.output,
    retryCount: r.retry_count,
    retryLimit: r.retry_limit,
    createdOn: new Date(r.created_on),
    startedOn: r.started_on ? new Date(r.started_on) : null,
    completedOn: r.completed_on ? new Date(r.completed_on) : null,
    startAfter: new Date(r.start_after),
  };
}

const QUEUE_COLUMNS = sql`id, name, state, data, output, retry_count, retry_limit, created_on, started_on, completed_on, start_after`;

async function queuedJobsOfTrace(op: OperatorDb, traceId: string): Promise<QueueJob[]> {
  if (!(await queueTableExists(op))) return [];
  const result = await unwrap(op).execute<QueueRow>(
    sql`select ${QUEUE_COLUMNS} from pgboss.job where data->>'traceId' = ${traceId} order by created_on limit 100`,
  );
  return result.rows.map(toQueueJob);
}

/** Trace ids ending in a short code's 8 characters, from the last 30 days (07 §1.3). */
export async function tracesBySuffix(op: OperatorDb, suffix: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const result = await unwrap(op).execute<{ trace_id: string }>(sql`
    select distinct trace_id from (
      select trace_id from audit_log where right(trace_id, 8) = ${suffix} and created_at >= ${since}
      union select trace_id from request_log where right(trace_id, 8) = ${suffix} and created_at >= ${since}
      union select trace_id from job_events where right(trace_id, 8) = ${suffix} and created_at >= ${since}
      union select trace_id from ai_calls where right(trace_id, 8) = ${suffix} and created_at >= ${since}
      union select trace_id from error_events where right(trace_id, 8) = ${suffix} and created_at >= ${since}
    ) t where trace_id is not null limit 20`);
  return result.rows.map((r) => r.trace_id);
}

export type SearchHit =
  | {
      kind: 'shipment' | 'quote' | 'supplier_invoice' | 'customer_invoice' | 'message';
      id: string;
      tenantId: string;
      label: string;
    }
  | { kind: 'user'; id: string; tenantId: string | null; label: string };

/** A shipment ref, quote number, invoice number or email address, across tenants. */
export async function searchObjects(op: OperatorDb, query: string): Promise<SearchHit[]> {
  const db = unwrap(op);
  const q = query.trim();
  if (!q) return [];
  const upper = q.toUpperCase();
  const lower = q.toLowerCase();
  const isEmail = /^[^\s@]+@[^\s@]+$/.test(q);
  const [ships, quoteRows, supplier, customer, people, mails] = await Promise.all([
    db
      .select({ id: shipments.id, tenantId: shipments.tenantId, label: shipments.ref })
      .from(shipments)
      .where(eq(sql`upper(${shipments.ref})`, upper))
      .limit(5),
    db
      .select({ id: quotes.id, tenantId: quotes.tenantId, label: quotes.number })
      .from(quotes)
      .where(eq(sql`upper(${quotes.number})`, upper))
      .limit(5),
    db
      .select({
        id: supplierInvoices.id,
        tenantId: supplierInvoices.tenantId,
        label: supplierInvoices.invoiceNumber,
      })
      .from(supplierInvoices)
      .where(eq(sql`upper(${supplierInvoices.invoiceNumber})`, upper))
      .limit(5),
    db
      .select({
        id: customerInvoices.id,
        tenantId: customerInvoices.tenantId,
        label: customerInvoices.number,
      })
      .from(customerInvoices)
      .where(eq(sql`upper(${customerInvoices.number})`, upper))
      .limit(5),
    isEmail
      ? db
          .select({ id: users.id, tenantId: users.tenantId, label: users.email })
          .from(users)
          .where(eq(sql`lower(${users.email})`, lower))
          .limit(5)
      : Promise.resolve([]),
    isEmail
      ? db
          .select({ id: messages.id, tenantId: messages.tenantId, label: messages.subject })
          .from(messages)
          .where(eq(sql`lower(${messages.fromAddress})`, lower))
          .orderBy(desc(messages.createdAt))
          .limit(10)
      : Promise.resolve([]),
  ]);
  return [
    ...ships.map((r) => ({ kind: 'shipment' as const, ...r })),
    ...quoteRows.map((r) => ({ kind: 'quote' as const, ...r })),
    ...supplier.map((r) => ({ kind: 'supplier_invoice' as const, ...r, label: r.label ?? q })),
    ...customer.map((r) => ({ kind: 'customer_invoice' as const, ...r })),
    ...people.map((r) => ({ kind: 'user' as const, ...r })),
    ...mails.map((r) => ({ kind: 'message' as const, ...r, label: r.label ?? '(no subject)' })),
  ];
}

// ---------- Errors (07 §4.5) ----------

export interface ErrorGroupRow {
  fingerprint: string;
  firstSeen: Date;
  lastSeen: Date;
  count24h: number;
  count7d: number;
  total: number;
  tenants: number;
  services: string[];
  kinds: string[];
  places: string[];
  message: string;
  latestTraceId: string | null;
  status: ErrorGroupStatus;
  note: string | null;
}

export async function listErrorGroups(
  op: OperatorDb,
  options: { now: Date; tenantId?: string | null; status?: ErrorGroupStatus | null; limit?: number },
): Promise<ErrorGroupRow[]> {
  const day = new Date(options.now.getTime() - 86_400_000);
  const week = new Date(options.now.getTime() - 7 * 86_400_000);
  const result = await unwrap(op).execute<{
    fingerprint: string;
    first_seen: Date;
    last_seen: Date;
    count_24h: number;
    count_7d: number;
    total: number;
    tenants: number;
    services: string[];
    kinds: string[];
    places: string[];
    message: string;
    latest_trace_id: string | null;
    status: ErrorGroupStatus | null;
    note: string | null;
  }>(sql`
    select e.fingerprint,
      min(e.created_at) as first_seen, max(e.created_at) as last_seen,
      count(*) filter (where e.created_at >= ${day})::int as count_24h,
      count(*) filter (where e.created_at >= ${week})::int as count_7d,
      count(*)::int as total,
      count(distinct e.tenant_id)::int as tenants,
      array_agg(distinct e.service) as services,
      array_agg(distinct e.kind) as kinds,
      array_remove(array_agg(distinct coalesce(e.context->>'job', e.context->>'path')), null) as places,
      (array_agg(e.message order by e.created_at desc))[1] as message,
      (array_agg(e.trace_id order by e.created_at desc))[1] as latest_trace_id,
      g.status, g.note
    from error_events e left join error_groups g on g.fingerprint = e.fingerprint
    where true ${options.tenantId ? sql`and e.tenant_id = ${options.tenantId}` : sql``}
    group by e.fingerprint, g.status, g.note
    having ${options.status ? sql`coalesce(g.status, 'open') = ${options.status}` : sql`true`}
    order by max(e.created_at) desc
    limit ${Math.min(options.limit ?? 100, 500)}`);
  return result.rows.map((r) => ({
    fingerprint: r.fingerprint,
    firstSeen: new Date(r.first_seen),
    lastSeen: new Date(r.last_seen),
    count24h: r.count_24h,
    count7d: r.count_7d,
    total: r.total,
    tenants: r.tenants,
    services: r.services,
    kinds: r.kinds,
    places: r.places,
    message: r.message,
    latestTraceId: r.latest_trace_id,
    status: r.status ?? 'open',
    note: r.note,
  }));
}

export async function errorEventsOf(op: OperatorDb, fingerprint: string, limit = 20) {
  return unwrap(op)
    .select({ event: errorEvents, tenantName: tenants.name })
    .from(errorEvents)
    .leftJoin(tenants, eq(tenants.id, errorEvents.tenantId))
    .where(eq(errorEvents.fingerprint, fingerprint))
    .orderBy(desc(errorEvents.createdAt))
    .limit(limit);
}

export async function setErrorGroup(
  op: OperatorDb,
  fingerprint: string,
  input: { status: ErrorGroupStatus; note: string | null },
): Promise<void> {
  await unwrap(op)
    .insert(errorGroups)
    .values({ fingerprint, ...input })
    .onConflictDoUpdate({ target: errorGroups.fingerprint, set: { ...input, updatedAt: sql`now()` } });
}

// ---------- Audit explorer (07 §4.7) ----------

export interface AuditFilter {
  tenantId?: string | null;
  actorType?: AuditActorType | null;
  actorUserId?: string | null;
  crewRoleKey?: CrewRoleKey | null;
  /** Exact action, or a prefix ending in "." ("operator."). */
  action?: string | null;
  subjectType?: string | null;
  subjectId?: string | null;
  from?: Date | null;
  to?: Date | null;
  /** Free text in the summary. */
  text?: string | null;
}

function auditWhere(filter: AuditFilter): SQL | undefined {
  return and(
    filter.tenantId ? eq(auditLog.tenantId, filter.tenantId) : undefined,
    filter.actorType ? eq(auditLog.actorType, filter.actorType) : undefined,
    filter.actorUserId ? eq(auditLog.actorUserId, filter.actorUserId) : undefined,
    filter.crewRoleKey ? eq(auditLog.actorRoleKey, filter.crewRoleKey) : undefined,
    filter.action
      ? filter.action.endsWith('.')
        ? ilike(auditLog.action, `${likeEscape(filter.action)}%`)
        : eq(auditLog.action, filter.action)
      : undefined,
    filter.subjectType ? eq(auditLog.subjectType, filter.subjectType) : undefined,
    filter.subjectId ? eq(auditLog.subjectId, filter.subjectId) : undefined,
    filter.from ? gte(auditLog.createdAt, filter.from) : undefined,
    filter.to ? lt(auditLog.createdAt, filter.to) : undefined,
    filter.text ? ilike(auditLog.summary, `%${likeEscape(filter.text)}%`) : undefined,
  );
}

export async function searchAuditForOps(
  op: OperatorDb,
  filter: AuditFilter,
  options: { cursor?: string | null; limit?: number } = {},
) {
  const limit = Math.min(options.limit ?? 50, 10_000);
  const rows = await unwrap(op)
    .select({
      id: auditLog.id,
      createdAt: auditLog.createdAt,
      tenantId: auditLog.tenantId,
      tenantName: tenants.name,
      actorType: auditLog.actorType,
      actorUserId: auditLog.actorUserId,
      actorName: users.name,
      actorRoleKey: auditLog.actorRoleKey,
      action: auditLog.action,
      subjectType: auditLog.subjectType,
      subjectId: auditLog.subjectId,
      summary: auditLog.summary,
      traceId: auditLog.traceId,
      ip: auditLog.ip,
      details: auditLog.details,
    })
    .from(auditLog)
    .leftJoin(tenants, eq(tenants.id, auditLog.tenantId))
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(and(auditWhere(filter), before(auditLog, options.cursor)))
    .orderBy(...newestFirst(auditLog))
    .limit(limit + 1);
  return page(rows, limit);
}

// ---------- Request log ----------

export interface RequestFilter {
  tenantId?: string | null;
  method?: string | null;
  /** 2, 3, 4 or 5 for the status class. */
  statusClass?: number | null;
  path?: string | null;
  from?: Date | null;
  to?: Date | null;
}

export async function listRequests(
  op: OperatorDb,
  filter: RequestFilter,
  options: { cursor?: string | null; limit?: number } = {},
) {
  const limit = Math.min(options.limit ?? 50, 200);
  const rows = await unwrap(op)
    .select({
      id: requestLog.id,
      createdAt: requestLog.createdAt,
      tenantId: requestLog.tenantId,
      tenantName: tenants.name,
      userId: requestLog.userId,
      userName: users.name,
      method: requestLog.method,
      path: requestLog.path,
      status: requestLog.status,
      durationMs: requestLog.durationMs,
      traceId: requestLog.traceId,
    })
    .from(requestLog)
    .leftJoin(tenants, eq(tenants.id, requestLog.tenantId))
    .leftJoin(users, eq(users.id, requestLog.userId))
    .where(
      and(
        filter.tenantId ? eq(requestLog.tenantId, filter.tenantId) : undefined,
        filter.method ? eq(requestLog.method, filter.method) : undefined,
        filter.statusClass
          ? and(
              gte(requestLog.status, filter.statusClass * 100),
              lte(requestLog.status, filter.statusClass * 100 + 99),
            )
          : undefined,
        filter.path ? ilike(requestLog.path, `%${likeEscape(filter.path)}%`) : undefined,
        filter.from ? gte(requestLog.createdAt, filter.from) : undefined,
        filter.to ? lt(requestLog.createdAt, filter.to) : undefined,
        before(requestLog, options.cursor),
      ),
    )
    .orderBy(...newestFirst(requestLog))
    .limit(limit + 1);
  return page(rows, limit);
}

// ---------- Jobs (07 §4.4) ----------

export type JobTab = 'queued' | 'active' | 'failed' | 'completed';

const TAB_STATES: Record<JobTab, string[]> = {
  queued: ['created', 'retry'],
  active: ['active'],
  failed: ['failed'],
  completed: ['completed', 'cancelled'],
};

export async function listQueueJobs(
  op: OperatorDb,
  options: {
    tab: JobTab;
    now: Date;
    tenantId?: string | null;
    name?: string | null;
    /** A job id, or text in the payload (a trace's short code is the end of its id). */
    search?: string | null;
    limit?: number;
  },
): Promise<QueueJob[]> {
  if (!(await queueTableExists(op))) return [];
  const states = TAB_STATES[options.tab];
  const recent =
    options.tab === 'completed'
      ? sql`and coalesce(completed_on, created_on) >= ${new Date(options.now.getTime() - 86_400_000)}`
      : sql``;
  const result = await unwrap(op).execute<QueueRow>(sql`
    select ${QUEUE_COLUMNS} from pgboss.job
    where state::text in (${sql.join(
      states.map((s) => sql`${s}`),
      sql`, `,
    )}) ${recent}
      ${options.tenantId ? sql`and data->>'tenantId' = ${options.tenantId}` : sql``}
      ${options.name ? sql`and name = ${options.name}` : sql``}
      ${
        options.search
          ? sql`and (id::text = ${options.search.toLowerCase()} or data::text ilike ${`%${likeEscape(options.search)}%`})`
          : sql``
      }
    order by created_on desc limit ${Math.min(options.limit ?? 100, 500)}`);
  return result.rows.map(toQueueJob);
}

export async function queueJobCounts(
  op: OperatorDb,
  now: Date,
  tenantId: string | null = null,
): Promise<Record<JobTab, number>> {
  const counts: Record<JobTab, number> = { queued: 0, active: 0, failed: 0, completed: 0 };
  if (!(await queueTableExists(op))) return counts;
  const result = await unwrap(op).execute<{ state: string; count: number }>(sql`
    select state::text as state, count(*)::int as count from pgboss.job
    where (state <> 'completed' or completed_on >= ${new Date(now.getTime() - 86_400_000)})
      ${tenantId ? sql`and data->>'tenantId' = ${tenantId}` : sql``}
    group by state`);
  for (const r of result.rows) {
    const tab = (Object.keys(TAB_STATES) as JobTab[]).find((t) => TAB_STATES[t].includes(r.state));
    if (tab) counts[tab] += r.count;
  }
  return counts;
}

export interface QueueSummary {
  name: string;
  queued: number;
  retry: number;
  active: number;
  /** When the oldest due job became due (created or retry): delayed jobs are not a backlog. */
  oldestQueuedAt: Date | null;
  lastCompletedAt: Date | null;
}

/**
 * Each job name's queue now (Overview and Jobs, design/screens/Ops "Job queues"). `now` is the app's clock
 * (a fake one in tests and design:serve); completed jobs older than a day are not read.
 */
export async function queueByName(
  op: OperatorDb,
  options: { now: Date; tenantId?: string | null },
): Promise<QueueSummary[]> {
  if (!(await queueTableExists(op))) return [];
  const result = await unwrap(op).execute<{
    name: string;
    queued: number;
    retry: number;
    active: number;
    oldest: Date | null;
    last_completed: Date | null;
  }>(sql`
    select name,
      count(*) filter (where state = 'created')::int as queued,
      count(*) filter (where state = 'retry')::int as retry,
      count(*) filter (where state = 'active')::int as active,
      min(greatest(created_on, start_after)) filter (where state in ('created', 'retry') and start_after <= ${options.now}) as oldest,
      max(completed_on) filter (where state = 'completed') as last_completed
    from pgboss.job
    where (state <> 'completed' or completed_on >= ${new Date(options.now.getTime() - 86_400_000)})
      ${options.tenantId ? sql`and data->>'tenantId' = ${options.tenantId}` : sql``}
    group by name order by name`);
  return result.rows.map((r) => ({
    name: r.name,
    queued: r.queued,
    retry: r.retry,
    active: r.active,
    oldestQueuedAt: r.oldest ? new Date(r.oldest) : null,
    lastCompletedAt: r.last_completed ? new Date(r.last_completed) : null,
  }));
}

export async function getQueueJob(op: OperatorDb, id: string): Promise<QueueJob | null> {
  if (!(await queueTableExists(op))) return null;
  const result = await unwrap(op).execute<QueueRow>(
    sql`select ${QUEUE_COLUMNS} from pgboss.job where id = ${id} limit 1`,
  );
  return result.rows[0] ? toQueueJob(result.rows[0]) : null;
}

/** System crons (pg-boss) and per-tenant schedules. */
export async function listSchedules(op: OperatorDb) {
  const db = unwrap(op);
  const tenantSchedules = await db
    .select({
      id: schedules.id,
      tenantId: schedules.tenantId,
      tenantName: tenants.name,
      jobKey: schedules.jobKey,
      cron: schedules.cron,
      timezone: schedules.timezone,
      enabled: schedules.enabled,
    })
    .from(schedules)
    .leftJoin(tenants, eq(tenants.id, schedules.tenantId))
    .orderBy(asc(tenants.name), asc(schedules.jobKey));
  let system: Array<{ name: string; cron: string; timezone: string }> = [];
  const exists = await db.execute<{ exists: boolean }>(
    sql`select to_regclass('pgboss.schedule') is not null as exists`,
  );
  if (exists.rows[0]?.exists) {
    const result = await db.execute<{ name: string; cron: string; timezone: string }>(
      sql`select name, cron, timezone from pgboss.schedule order by name`,
    );
    system = result.rows;
  }
  return { system, tenants: tenantSchedules };
}

/** Recent runs of jobs by name, for the Jobs page's "failed in the last 24 h" counts. */
export async function jobEventsByName(op: OperatorDb, since: Date, tenantId: string | null = null) {
  return unwrap(op)
    .select({
      jobName: jobEvents.jobName,
      succeeded: sql<number>`count(*) filter (where ${jobEvents.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) filter (where ${jobEvents.status} = 'failed')::int`,
      retrying: sql<number>`count(*) filter (where ${jobEvents.status} = 'retrying')::int`,
      p95: sql<number | null>`percentile_cont(0.95) within group (order by ${jobEvents.durationMs})`,
    })
    .from(jobEvents)
    .where(and(gt(jobEvents.createdAt, since), tenantId ? eq(jobEvents.tenantId, tenantId) : undefined))
    .groupBy(jobEvents.jobName)
    .orderBy(asc(jobEvents.jobName));
}

// ---------- Quality (07 §4.6, first signals) ----------

export async function approvalQuality(
  op: OperatorDb,
  options: { from: Date; to: Date; tenantId?: string | null },
) {
  return unwrap(op)
    .select({
      tenantId: approvals.tenantId,
      tenantName: tenants.name,
      crewRoleKey: approvals.crewRoleKey,
      kind: approvals.kind,
      decided: sql<number>`count(*)::int`,
      unedited: sql<number>`count(*) filter (where ${approvals.status} in ('executed', 'copied') and not ${approvals.edited})::int`,
      edited: sql<number>`count(*) filter (where ${approvals.edited})::int`,
      rejected: sql<number>`count(*) filter (where ${approvals.status} = 'rejected')::int`,
    })
    .from(approvals)
    .leftJoin(tenants, eq(tenants.id, approvals.tenantId))
    .where(
      and(
        inArray(approvals.status, ['approved', 'executing', 'executed', 'failed', 'copied', 'rejected']),
        isNotNull(approvals.decidedAt),
        gte(approvals.decidedAt, options.from),
        lt(approvals.decidedAt, options.to),
        options.tenantId ? eq(approvals.tenantId, options.tenantId) : undefined,
      ),
    )
    .groupBy(approvals.tenantId, tenants.name, approvals.crewRoleKey, approvals.kind)
    .orderBy(asc(tenants.name), asc(approvals.crewRoleKey), asc(approvals.kind));
}

/**
 * The quality page's other signals (07 §4.6) for a date range, across tenants or for one: how often
 * things need a person, what people corrected, how checks and links turned out, eval history, memory and
 * how fast drafts come. Each a small table; the approval outcomes are `approvalQuality`.
 */
export async function qualitySignals(
  op: OperatorDb,
  options: { from: Date; to: Date; tenantId?: string | null },
) {
  const db = unwrap(op);
  const t = (column: string) =>
    options.tenantId ? sql`and ${sql.raw(column)} = ${options.tenantId}` : sql``;
  const range = (column: string) =>
    sql`${sql.raw(column)} >= ${options.from} and ${sql.raw(column)} < ${options.to}`;
  const [needsReview, documentsReview, corrections, checkOutcomes, linking, evalHistory, memory, latency] =
    await Promise.all([
      // cross-tenant: the operator's quality page covers every tenant unless one is chosen.
      db.execute<{ classification: string | null; processed: number; needs_review: number }>(
        sql`select classification, count(*)::int as processed,
              count(*) filter (where status = 'needs_review')::int as needs_review
            from messages where direction = 'inbound' and source = 'live' and status in ('processed', 'needs_review')
              and ${range('received_at')} ${t('tenant_id')}
            group by 1 order by 2 desc`,
      ),
      db.execute<{ doc_type: string; processed: number; needs_review: number }>(
        sql`select d.doc_type, count(*)::int as processed,
              count(*) filter (where d.status = 'needs_review')::int as needs_review
            from documents d join files f on f.id = d.file_id and f.tenant_id = d.tenant_id
            where d.status in ('extracted', 'needs_review', 'verified') and ${range('f.created_at')}
              ${t('d.tenant_id')}
            group by 1 order by 2 desc`,
      ),
      db.execute<{ doc_type: string | null; field: string | null; corrections: number }>(
        sql`select d.doc_type, a.details->>'path' as field, count(*)::int as corrections
            from audit_log a left join documents d on d.id::text = a.subject_id::text and d.tenant_id = a.tenant_id
            where a.action = 'document.corrected' and ${range('a.created_at')} ${t('a.tenant_id')}
            group by 1, 2 order by 3 desc limit 20`,
      ),
      db.execute<{ kind: string; resolved: number; false_positive: number }>(
        sql`select kind, count(*)::int as resolved,
              count(*) filter (where resolution = 'false_positive' or status = 'dismissed')::int as false_positive
            from checks where status in ('resolved', 'dismissed') and resolved_at is not null
              and ${range('resolved_at')} ${t('tenant_id')}
            group by 1 order by 2 desc`,
      ),
      db.execute<{ link_method: string; linked: number }>(
        sql`select link_method, count(*)::int as linked from messages
            where link_method is not null and ${range('received_at')} ${t('tenant_id')}
            group by 1 order by 2 desc`,
      ),
      db.execute<{
        suite: string;
        started_at: Date;
        versions: Record<string, number>;
        pass_rate: number | null;
        provider: string;
      }>(
        sql`select suite, started_at, prompt_versions as versions, provider,
              (summary->>'passRate')::float as pass_rate
            from eval_runs where finished_at is not null and ${range('started_at')}
              ${options.tenantId ? sql`and (tenant_id is null or tenant_id = ${options.tenantId})` : sql``}
            order by suite, started_at desc limit 60`,
      ),
      db.execute<{
        crew_role_key: string;
        created: number;
        rules_confirmed: number;
        rules_dismissed: number;
        top_used: string | null;
      }>(
        sql`select crew_role_key, count(*)::int as created,
              count(*) filter (where kind = 'rule' and confirmed_at is not null)::int as rules_confirmed,
              count(*) filter (where kind = 'rule' and dismissed_at is not null)::int as rules_dismissed,
              (array_agg(title order by use_count desc) filter (where use_count > 0))[1] as top_used
            from memory_items where ${range('created_at')} ${t('tenant_id')}
            group by 1 order by 2 desc`,
      ),
      // From the message a draft answers (a quote's request, a WhatsApp message) to the approval.
      db.execute<{ crew_role_key: string; drafts: number; median_seconds: number | null }>(
        sql`select a.crew_role_key, count(*)::int as drafts,
              percentile_cont(0.5) within group (order by extract(epoch from a.created_at - coalesce(q.request_received_at, m.received_at)))::float as median_seconds
            from approvals a
            left join quotes q on a.kind = 'send_quote' and q.tenant_id = a.tenant_id and q.id::text = a.payload->>'quoteId'
            left join messages m on a.subject_type = 'message' and m.tenant_id = a.tenant_id and m.id::text = a.subject_id::text
            where coalesce(q.request_received_at, m.received_at) is not null and ${range('a.created_at')}
              ${t('a.tenant_id')}
            group by 1 order by 2 desc`,
      ),
    ]);
  return {
    needsReview: needsReview.rows,
    documentsReview: documentsReview.rows,
    corrections: corrections.rows,
    checkOutcomes: checkOutcomes.rows,
    linking: linking.rows,
    evalHistory: evalHistory.rows.map((r) => ({ ...r, started_at: new Date(r.started_at) })),
    memory: memory.rows,
    latency: latency.rows,
  };
}
