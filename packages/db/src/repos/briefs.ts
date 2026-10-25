import { and, desc, eq } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { briefs } from '../schema';

// The owner's morning briefs (02 §3.5): one a day per recipient, what it said, and whether it went out.

export type Brief = typeof briefs.$inferSelect;

/** The recipient's latest brief: its period's end is where the next brief starts (D16). */
export async function latestBrief(scope: TenantDb, userId: string): Promise<Brief | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(briefs)
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.recipientUserId, userId)))
    .orderBy(desc(briefs.periodEnd), desc(briefs.createdAt))
    .limit(1);
  return row ?? null;
}

export async function briefOn(
  scope: TenantDb,
  input: { userId: string; forDate: string },
): Promise<Brief | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(briefs)
    .where(
      tenantWhere(
        scope,
        briefs.tenantId,
        and(eq(briefs.recipientUserId, input.userId), eq(briefs.forDate, input.forDate)),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Stores the day's brief for a recipient. Once a day (02 §4.5): a second compose the same day returns the
 * first, unless `replace` (the demo's "Send brief now", logged) rewrites it.
 */
export async function saveBrief(
  scope: TenantDb,
  input: {
    forDate: string;
    periodStart: Date;
    periodEnd: Date;
    recipientUserId: string;
    content: Record<string, unknown>;
    textRendered: string;
    aiCallId: string | null;
    replace?: boolean;
  },
): Promise<{ id: string; created: boolean }> {
  const values = {
    tenantId: scope.tenantId,
    forDate: input.forDate,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    recipientUserId: input.recipientUserId,
    content: input.content,
    textRendered: input.textRendered,
    aiCallId: input.aiCallId,
    status: 'composed' as const,
  };
  const [row] = await unwrap(scope)
    .insert(briefs)
    .values({ ...values, tenantId: scope.tenantId })
    .onConflictDoNothing()
    .returning({ id: briefs.id });
  if (row) return { id: row.id, created: true };
  const existing = await briefOn(scope, { userId: input.recipientUserId, forDate: input.forDate });
  if (!existing) throw new Error('brief insert returned no row');
  if (!input.replace) return { id: existing.id, created: false };
  await unwrap(scope)
    .update(briefs)
    .set({ ...values, sentAt: null, messageId: null })
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, existing.id)));
  return { id: existing.id, created: true };
}

export async function markBriefSent(
  scope: TenantDb,
  input: { id: string; status: 'sent' | 'failed'; messageId: string | null; sentAt: Date; channel: string },
): Promise<void> {
  const [row] = await unwrap(scope)
    .select({ content: briefs.content })
    .from(briefs)
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, input.id)))
    .limit(1);
  await unwrap(scope)
    .update(briefs)
    .set({
      status: input.status,
      messageId: input.messageId,
      sentAt: input.sentAt,
      content: { ...(row?.content ?? {}), channel: input.channel },
    })
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, input.id)));
}

/** The latest briefs (the simulator's history, the Settings › Brief preview). */
export async function recentBriefs(scope: TenantDb, limit = 30): Promise<Brief[]> {
  return unwrap(scope)
    .select()
    .from(briefs)
    .where(tenantWhere(scope, briefs.tenantId))
    .orderBy(desc(briefs.periodEnd), desc(briefs.createdAt))
    .limit(limit);
}

/** Merges into a brief's content (the owner's pending "Reply YES" confirmation lives there, D6). */
export async function updateBriefContent(
  scope: TenantDb,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const [row] = await unwrap(scope)
    .select({ content: briefs.content })
    .from(briefs)
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, id)))
    .limit(1);
  if (!row) return;
  await unwrap(scope)
    .update(briefs)
    .set({ content: { ...row.content, ...patch } })
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, id)));
}
