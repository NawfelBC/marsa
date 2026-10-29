import 'server-only';
import { localDay, untilReal } from '@marsa/core/metrics';
import {
  approvalsRepo,
  metrics,
  liveRepo,
  notificationsRepo,
  shipmentViewsRepo,
  supplierInvoicesRepo,
  tenantsRepo,
} from '@marsa/db';
import { cache } from 'react';
import { businessNow, clock } from '@/lib/server';
import { requireAppUser } from '@/lib/session';

/**
 * What every app screen needs, loaded once per request: the user and scope, the tenant and its rules,
 * the approvals this user can decide (the nav count), their unread notifications, and the sidebar's quiet
 * counts (active shipments, supplier invoices needing review, crew members working today).
 */
export const shellData = cache(async () => {
  const { user, scope } = await requireAppUser();
  const [tenant, rules] = await Promise.all([tenantsRepo.getTenant(scope), tenantsRepo.getRules(scope)]);
  const now = await businessNow(scope);
  const today = untilReal(localDay(now, tenant.timezone), clock.now());
  const [pending, unread, notifications, activeShipments, invoiceViews, crew, working] = await Promise.all([
    approvalsRepo.pendingForUser(scope, user, rules),
    notificationsRepo.countUnreadNotifications(scope, user.id),
    notificationsRepo.listNotifications(scope, user.id, 8),
    shipmentViewsRepo.activeCount(scope),
    supplierInvoicesRepo.viewCounts(scope, {}),
    metrics.crewWorking(scope, today),
    liveRepo.anyWorking(scope, clock.now()),
  ]);
  return {
    user,
    scope,
    tenant,
    rules,
    pending,
    unread,
    notifications,
    now,
    activeShipments,
    invoicesToReview: invoiceViews.review,
    crew,
    /** A crew member is working right now: the sidebar's Live pulse. */
    working,
  };
});

export type ShellData = Awaited<ReturnType<typeof shellData>>;
