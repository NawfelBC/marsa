import 'server-only';
import { localDay, untilReal } from '@marsa/core/metrics';
import { approvalsRepo, metrics, notificationsRepo, shipmentViewsRepo, tenantsRepo } from '@marsa/db';
import { cache } from 'react';
import { businessNow, clock } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

/**
 * What every app screen needs, loaded once per request: the user and scope, the tenant and its rules,
 * the approvals this user can decide (the nav count), their unread notifications, and the sidebar's quiet
 * counts (active shipments, crew members working today).
 */
export const shellData = cache(async () => {
  const { user, scope } = await requireAppUser();
  const [tenant, rules] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.getRules(scope)]);
  const now = await businessNow(scope);
  const today = untilReal(localDay(now, tenant.timezone), clock.now());
  const [pending, unread, notifications, activeShipments, crew] = await Promise.all([
    approvalsRepo.pendingForUser(scope, user, rules),
    notificationsRepo.countUnreadNotifications(scope, user.id),
    notificationsRepo.listNotifications(scope, user.id, 8),
    shipmentViewsRepo.activeCount(scope),
    metrics.crewWorking(scope, today),
  ]);
  return { user, scope, tenant, rules, pending, unread, notifications, now, activeShipments, crew };
});

export type ShellData = Awaited<ReturnType<typeof shellData>>;
