import type { CrewRoleKey } from '@marsa/core/crew';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { memoryItems, organizations, users } from '../schema';

// Memory selection for a prompt (06-ai-layer §9): the tenant's active rules whose scope matches, most
// specific first, and the best-scoring active examples. Memory never crosses tenants.

export interface MemoryScope {
  organizationId?: string | null;
  lane?: string | null;
  docType?: string | null;
}

function matches(itemScope: MemoryScope, scope: MemoryScope): boolean {
  return (
    (!itemScope.organizationId || itemScope.organizationId === scope.organizationId) &&
    (!itemScope.lane || itemScope.lane === scope.lane) &&
    (!itemScope.docType || itemScope.docType === scope.docType)
  );
}

function specificity(itemScope: MemoryScope): number {
  return (
    Number(Boolean(itemScope.organizationId)) +
    Number(Boolean(itemScope.lane)) +
    Number(Boolean(itemScope.docType))
  );
}

function exampleScore(itemScope: MemoryScope, scope: MemoryScope): number {
  return (
    (itemScope.organizationId && itemScope.organizationId === scope.organizationId ? 3 : 0) +
    (itemScope.lane && itemScope.lane === scope.lane ? 2 : 0) +
    (itemScope.docType && itemScope.docType === scope.docType ? 2 : 0)
  );
}

export async function memoryForPrompt(
  scope: TenantDb,
  args: {
    promptKey: string;
    crewRoleKey: CrewRoleKey | null;
    scope: MemoryScope;
    maxRules: number;
    maxExamples: number;
  },
) {
  const rows = await unwrap(scope)
    .select({
      id: memoryItems.id,
      kind: memoryItems.kind,
      crewRoleKey: memoryItems.crewRoleKey,
      title: memoryItems.title,
      instruction: memoryItems.instruction,
      before: memoryItems.before,
      after: memoryItems.after,
      scope: memoryItems.scope,
      createdAt: memoryItems.createdAt,
    })
    .from(memoryItems)
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.promptKey, args.promptKey),
        eq(memoryItems.active, true),
        isNull(memoryItems.dismissedAt),
      ),
    )
    .orderBy(desc(memoryItems.createdAt))
    .limit(500);
  const usable = rows.filter((r) => !args.crewRoleKey || r.crewRoleKey === args.crewRoleKey);
  const rules = usable
    .filter((r) => r.kind === 'rule' && r.instruction && matches(r.scope, args.scope))
    .sort(
      (a, b) => specificity(b.scope) - specificity(a.scope) || b.createdAt.getTime() - a.createdAt.getTime(),
    )
    .slice(0, args.maxRules)
    .map((r) => ({ id: r.id, instruction: r.instruction! }));
  const examples = usable
    .filter((r) => r.kind === 'example')
    .sort(
      (a, b) =>
        exampleScore(b.scope, args.scope) - exampleScore(a.scope, args.scope) ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    )
    .slice(0, args.maxExamples)
    .map((r) => ({ id: r.id, title: r.title, before: r.before, after: r.after }));
  return { rules, examples };
}

/** Counts the use of injected memory items (06 §6 step 13). */
export async function markMemoryUsed(scope: TenantDb, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await unwrap(scope)
    .update(memoryItems)
    .set({ useCount: sql`${memoryItems.useCount} + 1`, lastUsedAt: at })
    .where(tenantWhere(scope, memoryItems.tenantId, and(inArray(memoryItems.id, ids))));
}

// ---------- Rule proposals (02 §4.1, D20) ----------

const DAY = 86_400_000;

/** The corrections people made to drafts (the examples), for the nightly pattern search. */
export async function correctionsSince(scope: TenantDb, since: Date) {
  const rows = await unwrap(scope)
    .select({
      id: memoryItems.id,
      crewRoleKey: memoryItems.crewRoleKey,
      promptKey: memoryItems.promptKey,
      scope: memoryItems.scope,
      before: memoryItems.before,
      after: memoryItems.after,
      createdAt: memoryItems.createdAt,
    })
    .from(memoryItems)
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.kind, 'example'),
        sql`${memoryItems.before} is not null and ${memoryItems.after} is not null`,
        sql`${memoryItems.createdAt} >= ${since}`,
      ),
    )
    .orderBy(desc(memoryItems.createdAt))
    .limit(2000);
  return rows.map((r) => ({
    id: r.id,
    crewRoleKey: r.crewRoleKey,
    promptKey: r.promptKey,
    organizationId: r.scope.organizationId ?? null,
    before: r.before,
    after: r.after,
    createdAt: r.createdAt,
  }));
}

/**
 * Groups (`crew|prompt|organization`) not to propose for: a rule exists (confirmed or waiting), or a
 * proposal was dismissed (or found no rule) in the last 30 days.
 */
export async function quietGroups(scope: TenantDb, now: Date): Promise<Set<string>> {
  const rows = await unwrap(scope)
    .select({
      crewRoleKey: memoryItems.crewRoleKey,
      promptKey: memoryItems.promptKey,
      scope: memoryItems.scope,
      dismissedAt: memoryItems.dismissedAt,
    })
    .from(memoryItems)
    .where(tenantWhere(scope, memoryItems.tenantId, eq(memoryItems.kind, 'rule')));
  const cutoff = now.getTime() - 30 * DAY;
  return new Set(
    rows
      .filter((r) => !r.dismissedAt || r.dismissedAt.getTime() > cutoff)
      .map((r) => `${r.crewRoleKey}|${r.promptKey}|${r.scope.organizationId ?? ''}`),
  );
}

/** A rule the crew proposes: inactive until a manager or the operator confirms it (D20). */
export async function proposeRule(
  scope: TenantDb,
  input: {
    crewRoleKey: CrewRoleKey;
    promptKey: string;
    organizationId: string | null;
    instruction: string;
    evidence: string;
    correctionIds: string[];
    signature: string[];
    now: Date;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(memoryItems)
    .values({
      tenantId: scope.tenantId,
      crewRoleKey: input.crewRoleKey,
      promptKey: input.promptKey,
      kind: 'rule',
      title: input.instruction.slice(0, 160),
      instruction: input.instruction,
      evidence: input.evidence,
      context: { correctionIds: input.correctionIds, signature: input.signature, proposed: true },
      scope: input.organizationId ? { organizationId: input.organizationId } : {},
      active: false,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning({ id: memoryItems.id });
  return row!.id;
}

/** A pattern the AI found no rule in: kept quiet for 30 days like a dismissal. */
export async function markNoRule(
  scope: TenantDb,
  input: {
    crewRoleKey: CrewRoleKey;
    promptKey: string;
    organizationId: string | null;
    reason: string;
    now: Date;
  },
): Promise<void> {
  await unwrap(scope)
    .insert(memoryItems)
    .values({
      tenantId: scope.tenantId,
      crewRoleKey: input.crewRoleKey,
      promptKey: input.promptKey,
      kind: 'rule',
      title: 'No rule',
      evidence: input.reason,
      context: { proposed: true, noRule: true },
      scope: input.organizationId ? { organizationId: input.organizationId } : {},
      active: false,
      dismissedAt: input.now,
      createdAt: input.now,
      updatedAt: input.now,
    });
}

/** Rules waiting for a person ("What it learned · n to confirm"), per crew member when given. */
export async function proposals(scope: TenantDb, crewRoleKey?: CrewRoleKey) {
  return unwrap(scope)
    .select({
      id: memoryItems.id,
      crewRoleKey: memoryItems.crewRoleKey,
      promptKey: memoryItems.promptKey,
      title: memoryItems.title,
      instruction: memoryItems.instruction,
      evidence: memoryItems.evidence,
      scope: memoryItems.scope,
      createdAt: memoryItems.createdAt,
    })
    .from(memoryItems)
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.kind, 'rule'),
        eq(memoryItems.active, false),
        isNull(memoryItems.confirmedAt),
        isNull(memoryItems.dismissedAt),
        crewRoleKey ? eq(memoryItems.crewRoleKey, crewRoleKey) : undefined,
      ),
    )
    .orderBy(desc(memoryItems.createdAt));
}

/** "Make it a rule": the proposal becomes an active rule, worded as the person left it. */
export async function confirmProposal(
  scope: TenantDb,
  input: {
    id: string;
    userId: string;
    instruction: string;
    /** What code applies (option order, quote currency), from the person's words; undefined keeps it. */
    action?: Record<string, unknown> | null;
    now: Date;
  },
): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(memoryItems)
    .set({
      ...(input.action !== undefined ? { action: input.action } : {}),
      active: true,
      instruction: input.instruction,
      // The shown title follows the wording only when the person changed it.
      title: sql`case when ${memoryItems.instruction} = ${input.instruction} then ${memoryItems.title} else ${input.instruction.slice(0, 160)} end`,
      confirmedBy: input.userId,
      confirmedAt: input.now,
      updatedAt: input.now,
    })
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.id, input.id),
        eq(memoryItems.kind, 'rule'),
        isNull(memoryItems.confirmedAt),
        isNull(memoryItems.dismissedAt),
      ),
    )
    .returning({ id: memoryItems.id });
  return rows.length > 0;
}

/** "Ignore": the proposal is dismissed; the same pattern is not proposed again for 30 days. */
export async function dismissProposal(scope: TenantDb, input: { id: string; now: Date }): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(memoryItems)
    .set({ dismissedAt: input.now, updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.id, input.id),
        eq(memoryItems.kind, 'rule'),
        isNull(memoryItems.confirmedAt),
        isNull(memoryItems.dismissedAt),
      ),
    )
    .returning({ id: memoryItems.id });
  return rows.length > 0;
}

export async function getMemoryItem(scope: TenantDb, id: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(memoryItems)
    .where(tenantWhere(scope, memoryItems.tenantId, eq(memoryItems.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * A crew member's confirmed rules, on or switched off ("Rule since 9 Oct · confirmed by Faisal"), with the
 * customer a rule is for and whether code applies it.
 */
export async function rulesOf(scope: TenantDb, crewRoleKey: CrewRoleKey) {
  const confirmer = alias(users, 'confirmer');
  return unwrap(scope)
    .select({
      id: memoryItems.id,
      instruction: memoryItems.instruction,
      title: memoryItems.title,
      action: memoryItems.action,
      active: memoryItems.active,
      confirmedAt: memoryItems.confirmedAt,
      confirmedByName: confirmer.name,
      organizationName: organizations.name,
      useCount: memoryItems.useCount,
      lastUsedAt: memoryItems.lastUsedAt,
    })
    .from(memoryItems)
    .leftJoin(confirmer, eq(confirmer.id, memoryItems.confirmedBy))
    .leftJoin(
      organizations,
      and(
        eq(organizations.tenantId, memoryItems.tenantId),
        sql`${organizations.id}::text = ${memoryItems.scope} ->> 'organizationId'`,
      ),
    )
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.crewRoleKey, crewRoleKey),
        eq(memoryItems.kind, 'rule'),
        isNotNull(memoryItems.confirmedAt),
      ),
    )
    .orderBy(desc(memoryItems.confirmedAt));
}

/** Examples from edits a crew member uses now (active immediately, D20): the "What it learned" count. */
export async function exampleCount(scope: TenantDb, crewRoleKey: CrewRoleKey): Promise<number> {
  const [row] = await unwrap(scope)
    .select({ n: sql<number>`count(*)::int` })
    .from(memoryItems)
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.crewRoleKey, crewRoleKey),
        eq(memoryItems.kind, 'example'),
        eq(memoryItems.active, true),
      ),
    );
  return row?.n ?? 0;
}

/** A confirmed rule switched off or on again (02 §4.1); proposals are decided, not switched. */
export async function setRuleActive(
  scope: TenantDb,
  input: { id: string; active: boolean; now: Date },
): Promise<{ instruction: string | null; title: string } | null> {
  const [row] = await unwrap(scope)
    .update(memoryItems)
    .set({ active: input.active, updatedAt: input.now })
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.id, input.id),
        eq(memoryItems.kind, 'rule'),
        isNotNull(memoryItems.confirmedAt),
      ),
    )
    .returning({ instruction: memoryItems.instruction, title: memoryItems.title });
  return row ?? null;
}

/**
 * A customer's rules code applies (option order, quote currency), newest confirmed first: active,
 * confirmed, with an action, for that customer or for everyone.
 */
export async function codeRulesFor(
  scope: TenantDb,
  input: { crewRoleKey: CrewRoleKey; organizationId: string | null },
) {
  return unwrap(scope)
    .select({ id: memoryItems.id, action: memoryItems.action, scope: memoryItems.scope })
    .from(memoryItems)
    .where(
      tenantWhere(
        scope,
        memoryItems.tenantId,
        eq(memoryItems.crewRoleKey, input.crewRoleKey),
        eq(memoryItems.kind, 'rule'),
        eq(memoryItems.active, true),
        isNotNull(memoryItems.confirmedAt),
        isNotNull(memoryItems.action),
        input.organizationId
          ? sql`coalesce(${memoryItems.scope} ->> 'organizationId', ${input.organizationId}) = ${input.organizationId}`
          : sql`${memoryItems.scope} ->> 'organizationId' is null`,
      ),
    )
    .orderBy(
      // A customer's own rule before a rule for everyone, then the newest.
      sql`(${memoryItems.scope} ->> 'organizationId') is null`,
      desc(memoryItems.confirmedAt),
    );
}
