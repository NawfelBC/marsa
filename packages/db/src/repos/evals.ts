import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { unwrap, type OperatorDb, type SystemDb } from '../scope';
import { aiCalls, evalCases, evalResults, evalRuns } from '../schema';

// Evaluation runs (06 §14): `pnpm eval` and the console's eval.run job record a run and one result per
// case. Golden-set runs carry no tenant; a tenant's golden test (crew mode gate, D9) sets tenant_id.

export async function createEvalRun(
  system: SystemDb,
  input: {
    tenantId: string | null;
    suite: string;
    provider: string;
    modelMap: Record<string, string>;
    promptVersions: Record<string, number>;
  },
): Promise<string> {
  // cross-tenant: system writer; the run carries its own tenant (or none).
  const [row] = await unwrap(system).insert(evalRuns).values(input).returning({ id: evalRuns.id });
  return row!.id;
}

export async function recordEvalResult(
  system: SystemDb,
  input: {
    runId: string;
    caseId: string;
    passed: boolean;
    score: number;
    fieldResults: Record<string, unknown>;
    aiCallId: string | null;
  },
): Promise<void> {
  // cross-tenant: results belong to their run.
  await unwrap(system).insert(evalResults).values(input);
}

export async function finishEvalRun(
  system: SystemDb,
  runId: string,
  summary: Record<string, unknown>,
  finishedAt: Date,
): Promise<void> {
  // cross-tenant: the run row is addressed by id.
  await unwrap(system).update(evalRuns).set({ summary, finishedAt }).where(eq(evalRuns.id, runId));
}

/** Cases added from the operator console ("Add to golden set"), for one prompt key. */
export async function consoleCases(system: SystemDb, promptKey: string) {
  // cross-tenant: golden cases are shared across tenants by design; the operator edits them on save.
  return unwrap(system)
    .select()
    .from(evalCases)
    .where(eq(evalCases.promptKey, promptKey))
    .orderBy(asc(evalCases.createdAt));
}

export async function listEvalRuns(
  op: OperatorDb | SystemDb,
  options: { suite?: string; limit?: number } = {},
) {
  return unwrap(op)
    .select()
    .from(evalRuns)
    .where(options.suite ? eq(evalRuns.suite, options.suite) : undefined)
    .orderBy(desc(evalRuns.startedAt))
    .limit(Math.min(options.limit ?? 50, 200));
}

export async function evalRunResults(op: OperatorDb | SystemDb, runId: string) {
  return unwrap(op)
    .select()
    .from(evalResults)
    .where(eq(evalResults.runId, runId))
    .orderBy(asc(evalResults.caseId));
}

/** Cost per trace (every attempt of an eval case: retries, repairs, escalation), for a run's report. */
export async function traceCosts(system: SystemDb, traceIds: string[]): Promise<Map<string, number>> {
  if (traceIds.length === 0) return new Map();
  // cross-tenant: eval calls are system calls, looked up by trace.
  const rows = await unwrap(system)
    .select({ traceId: aiCalls.traceId, cost: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
    .from(aiCalls)
    .where(inArray(aiCalls.traceId, traceIds))
    .groupBy(aiCalls.traceId);
  return new Map(rows.map((r) => [r.traceId, Number(r.cost)]));
}

/** "Add to golden set" (07 §4.3): an operator saves a call's input with the corrected expected output. */
export async function addEvalCase(
  op: OperatorDb,
  input: {
    suite: string;
    promptKey: string;
    inputRef: Record<string, unknown>;
    expected: Record<string, unknown>;
    tags: string[];
    createdFromAiCallId: string;
  },
): Promise<string> {
  // cross-tenant: golden cases carry no tenant.
  const [row] = await unwrap(op)
    .insert(evalCases)
    .values({ ...input, tenantId: null })
    .returning({ id: evalCases.id });
  return row!.id;
}

export async function getEvalRun(op: OperatorDb | SystemDb, id: string) {
  const [row] = await unwrap(op).select().from(evalRuns).where(eq(evalRuns.id, id)).limit(1);
  return row ?? null;
}

/** The run of the same suite just before this one, for the "diff vs previous run" (07 §4.10). */
export async function previousEvalRun(op: OperatorDb | SystemDb, run: { suite: string; startedAt: Date }) {
  const [row] = await unwrap(op)
    .select()
    .from(evalRuns)
    .where(
      and(
        eq(evalRuns.suite, run.suite),
        lt(evalRuns.startedAt, run.startedAt),
        sql`${evalRuns.finishedAt} is not null`,
      ),
    )
    .orderBy(desc(evalRuns.startedAt))
    .limit(1);
  return row ?? null;
}
