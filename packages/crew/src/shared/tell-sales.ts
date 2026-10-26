import { usersRepo, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';

/** An in-app note to the sales team and the owner about a quote that needs them (internal, D4). */
export async function tellSales(
  deps: { scope: TenantDb; notifier: Notifier; log?: Logger },
  quoteId: string | null,
  note: { title: string; body: string | null },
): Promise<void> {
  const team = (await usersRepo.listUsers(deps.scope)).filter(
    (u) => u.isActive && u.role !== 'operator' && (u.department === 'sales' || u.role === 'owner'),
  );
  if (team.length === 0) return;
  await deps.notifier
    .notify({
      tenantId: deps.scope.tenantId,
      recipients: team.map((u) => ({ userId: u.id })),
      channels: ['in_app'],
      kind: 'system',
      title: note.title,
      body: note.body,
      link: quoteId ? `/app/quotes/${quoteId}` : '/app/quotes',
      traceId: deps.scope.ctx.traceId,
    })
    .catch((error: unknown) => deps.log?.warn({ event: 'sales.notify_failed', err: error }));
}
