import type { CrewRoleKey } from '@marsa/core/crew';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { memoryItems } from '../schema';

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
