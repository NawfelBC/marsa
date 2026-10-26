import 'server-only';
import { routeInboundWhatsApp, type InboundRoute, type InboundWhatsApp } from '@marsa/crew';
import type { TenantDb } from '@marsa/db';
import { runWithContext } from '@marsa/observability';
import { queue } from './queue';

// The simulator's inbound path in the web app: the shared routing (packages/crew), its jobs queued in the
// message's tenant and trace.

export type { InboundRoute, InboundWhatsApp };

export function receiveWhatsApp(scope: TenantDb, input: InboundWhatsApp): Promise<InboundRoute> {
  return routeInboundWhatsApp(
    {
      scope,
      send: (job, payload, options) =>
        runWithContext({ tenantId: scope.tenantId, traceId: scope.ctx.traceId }, () =>
          queue().send(job, payload, options ?? {}),
        ),
    },
    input,
  );
}
