import type { AiErrorKind, AiTier } from '@marsa/core/enums';
import type { CrewRoleKey } from '@marsa/core/crew';
import { and, eq, gte, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type SystemDb, type TenantDb } from '../scope';
import { aiCalls } from '../schema';

// Recording AI calls (06-ai-layer §6 step 12): one row per attempt, successful or not, including repairs
// and escalations. Operators read them in the console; clients never see raw prompts (06 §13).

export interface AiCallRecord {
  crewRoleKey: CrewRoleKey | null;
  promptKey: string;
  promptVersion: number;
  provider: string;
  model: string;
  tier: AiTier;
  input: unknown;
  outputRaw: string | null;
  outputParsed: unknown;
  schemaValid: boolean;
  repairAttempted: boolean;
  errorKind: AiErrorKind | null;
  errorMessage: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  latencyMs: number | null;
  confidence: number | null;
  traceId: string;
  jobId: string | null;
  subjectType: string | null;
  subjectId: string | null;
  attempt: number;
  replayOfId: string | null;
}

function values(tenantId: string | null, r: AiCallRecord) {
  return { ...r, tenantId, input: r.input as never, outputParsed: r.outputParsed as never };
}

export async function recordAiCall(scope: TenantDb, record: AiCallRecord): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(aiCalls)
    .values(values(scope.tenantId, record))
    .returning({ id: aiCalls.id });
  return row!.id;
}

/** Calls without a tenant (evals against the golden sets, operator replays of system calls). */
export async function recordSystemAiCall(system: SystemDb, record: AiCallRecord): Promise<string> {
  // cross-tenant: system calls carry no tenant.
  const [row] = await unwrap(system)
    .insert(aiCalls)
    .values(values(null, record))
    .returning({ id: aiCalls.id });
  return row!.id;
}

/** Month-to-date AI spend of the tenant in USD (06 §12), from the given month start. */
export async function spendSince(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ usd: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
    .from(aiCalls)
    .where(tenantWhere(scope, aiCalls.tenantId, gte(aiCalls.createdAt, since)));
  return Number(row?.usd ?? 0);
}

/**
 * Calls this tenant made to a real provider since `since` (the demo's daily cap, B94). Replays cost
 * nothing and budget holds never reached the provider, so neither counts.
 */
export async function liveCallsSince(scope: TenantDb, since: Date): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(aiCalls)
    .where(
      tenantWhere(
        scope,
        aiCalls.tenantId,
        and(
          gte(aiCalls.createdAt, since),
          sql`${aiCalls.provider} not like 'fake%'`,
          sql`${aiCalls.errorKind} is distinct from 'budget_hold'`,
        ),
      ),
    );
  return row?.n ?? 0;
}

/** One call of this tenant (callAi results, replay sources). */
export async function getAiCall(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(aiCalls)
    .where(tenantWhere(scope, aiCalls.tenantId, and(eq(aiCalls.id, id))))
    .limit(1);
  return row ?? null;
}
