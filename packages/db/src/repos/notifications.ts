import type { NotificationKind } from '@marsa/core/enums';
import { count, desc, eq, isNull } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { notifications, users } from '../schema';

/** In-app notification for a user of this tenant. Created only through internalNotify (D4). */
export async function createNotification(
  scope: TenantDb,
  input: {
    userId: string;
    kind: NotificationKind;
    title: string;
    body?: string | null;
    link?: string | null;
  },
) {
  const recipient = await unwrap(scope)
    .select({ id: users.id })
    .from(users)
    .where(tenantWhere(scope, users.tenantId, eq(users.id, input.userId)))
    .limit(1);
  if (!recipient[0]) throw new Error('Notification recipient is not a user of this tenant');
  const [row] = await unwrap(scope)
    .insert(notifications)
    .values({ tenantId: scope.tenantId, ...input })
    .returning();
  return row!;
}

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
