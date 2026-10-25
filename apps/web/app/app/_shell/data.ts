import 'server-only';
import { approvalsRepo, notificationsRepo, tenantsRepo } from '@marsa/db';
import { cache } from 'react';
import { businessNow } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

/**
 * What every app screen needs, loaded once per request: the user and scope, the tenant and its rules,
 * the approvals this user can decide (the nav badge) and their notifications.
 */
export const shellData = cache(async () => {
  const { user, scope } = await requireAppUser();
  const [tenant, rules] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.getRules(scope)]);
  const [pending, unread, notifications] = await Promise.all([
    approvalsRepo.pendingForUser(scope, user, rules),
    notificationsRepo.countUnreadNotifications(scope, user.id),
    notificationsRepo.listNotifications(scope, user.id, 8),
  ]);
  const now = await businessNow(scope);
  return { user, scope, tenant, rules, pending, unread, notifications, now };
});

export type ShellData = Awaited<ReturnType<typeof shellData>>;
