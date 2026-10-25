import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { briefs, whatsappConfirmations } from '../schema';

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
    /** `skipped`: the day was looked at and nothing was sent (a quiet tenant), so it is not looked at again. */
    status?: 'composed' | 'skipped';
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
    status: input.status ?? ('composed' as const),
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

/**
 * Takes the brief for sending, once: a retried or overlapping job finds it taken and sends nothing, so the
 * owner never gets the same brief twice (02 §4.5).
 */
export async function claimForSending(scope: TenantDb, id: string): Promise<boolean> {
  const rows = await unwrap(scope)
    .update(briefs)
    .set({ status: 'sending' })
    .where(
      tenantWhere(scope, briefs.tenantId, eq(briefs.id, id), inArray(briefs.status, ['composed', 'failed'])),
    )
    .returning({ id: briefs.id });
  return rows.length > 0;
}

/** The send failed before anything went out: the brief can be tried again. */
export async function markBriefFailed(scope: TenantDb, id: string): Promise<void> {
  await unwrap(scope)
    .update(briefs)
    .set({ status: 'failed' })
    .where(tenantWhere(scope, briefs.tenantId, eq(briefs.id, id), eq(briefs.status, 'sending')));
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

export interface Confirmation {
  approvalId: string;
  question: string;
  expiresAt: Date;
}

/** Waits for the user's YES to this approval (D6); a newer question replaces an older one. */
export async function setConfirmation(
  scope: TenantDb,
  input: { userId: string; approvalId: string; question: string; expiresAt: Date },
): Promise<void> {
  await unwrap(scope)
    .insert(whatsappConfirmations)
    .values({ ...input, tenantId: scope.tenantId })
    .onConflictDoUpdate({
      target: [whatsappConfirmations.tenantId, whatsappConfirmations.userId],
      set: { approvalId: input.approvalId, question: input.question, expiresAt: input.expiresAt },
    });
}

/** The user's confirmation still within its time, if any. */
export async function pendingConfirmation(
  scope: TenantDb,
  userId: string,
  now: Date,
): Promise<Confirmation | null> {
  const [row] = await unwrap(scope)
    .select({
      approvalId: whatsappConfirmations.approvalId,
      question: whatsappConfirmations.question,
      expiresAt: whatsappConfirmations.expiresAt,
    })
    .from(whatsappConfirmations)
    .where(
      tenantWhere(
        scope,
        whatsappConfirmations.tenantId,
        eq(whatsappConfirmations.userId, userId),
        gt(whatsappConfirmations.expiresAt, now),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function clearConfirmation(scope: TenantDb, userId: string): Promise<void> {
  await unwrap(scope)
    .delete(whatsappConfirmations)
    .where(tenantWhere(scope, whatsappConfirmations.tenantId, eq(whatsappConfirmations.userId, userId)));
}
