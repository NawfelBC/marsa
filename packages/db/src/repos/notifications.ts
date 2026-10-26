import type { NotificationKind } from '@marsa/core/enums';
import { count, desc, eq, gte, isNull } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { notifications } from '../schema';

// Reading a user's in-app notifications. Creating them is internalNotify's job (`@marsa/db/notify-store`).

export async function listNotifications(scope: TenantDb, userId: string, limit = 20) {
  return unwrap(scope)
    .select()
    .from(notifications)
    .where(tenantWhere(scope, notifications.tenantId, eq(notifications.userId, userId)))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function countUnreadNotifications(scope: TenantDb, userId: string): Promise<number> {
  const rows = await unwrap(scope)
    .select({ n: count() })
    .from(notifications)
    .where(
      tenantWhere(
        scope,
        notifications.tenantId,
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    );
  return rows[0]?.n ?? 0;
}

export async function markAllNotificationsRead(scope: TenantDb, userId: string, at: Date) {
  await unwrap(scope)
    .update(notifications)
    .set({ readAt: at })
    .where(
      tenantWhere(
        scope,
        notifications.tenantId,
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    );
}

/** Whether anyone got this notice (kind and link) since a time: alerts that repeat are sent once a while. */
export async function sentSince(
  scope: TenantDb,
  input: { kind: NotificationKind; link: string; since: Date },
): Promise<boolean> {
  const [row] = await unwrap(scope)
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      tenantWhere(
        scope,
        notifications.tenantId,
        eq(notifications.kind, input.kind),
        eq(notifications.link, input.link),
        gte(notifications.createdAt, input.since),
      ),
    )
    .limit(1);
  return row !== undefined;
}
