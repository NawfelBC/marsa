import type { NotificationKind } from '@marsa/core/enums';
import { eq } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from './scope';
import { notifications, users } from './schema';

// Creating in-app notifications (D4). A separate entry point (`@marsa/db/notify-store`) that ESLint lets
// only internalNotify import, so every notification passes its recipient checks.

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
