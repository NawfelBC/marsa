import { newTraceId } from '@marsa/core/trace';
import { asSystem, mailSyncRepo, recordErrorEvent } from '@marsa/db';
import { verifyGraphClientState } from '@marsa/integrations';
import { runWithContext } from '@marsa/observability';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedRoute } from '@/lib/request-context';
import { db, env, logger } from '@/lib/server';

// Microsoft Graph change notifications (04 §4: validate, keep the raw event in the job payload, enqueue;
// never slow work inline). Each notification only says "this mailbox has something new": mail.sync
// reads it, so a notification delivered twice stores nothing twice (M5 gate). A notification whose
// clientState does not match its mailbox is refused and counted as a signature failure (07 §5).

export const dynamic = 'force-dynamic';

const Notification = z.object({
  subscriptionId: z.string().min(1).max(200),
  clientState: z.string().max(500).optional(),
  changeType: z.string().max(50).optional(),
  resource: z.string().max(1000).optional(),
  lifecycleEvent: z.string().max(100).optional(),
});
const Body = z.object({ value: z.array(z.unknown()).max(1000) });

export const POST = tracedRoute(async (request: NextRequest) => {
  // Subscription validation: echo the token as plain text within 10 seconds.
  const validationToken = request.nextUrl.searchParams.get('validationToken');
  if (validationToken !== null) {
    return new Response(validationToken.slice(0, 1024), {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  const system = asSystem(db());
  for (const raw of body.data.value) {
    const n = Notification.safeParse(raw);
    if (!n.success) continue;
    const mailbox = await mailSyncRepo.mailboxBySubscription(system, n.data.subscriptionId);
    if (!mailbox || !mailbox.isActive) continue;
    if (!verifyGraphClientState(env().AUTH_SECRET, mailbox.mailboxId, n.data.clientState)) {
      logger().warn({ event: 'webhook.graph.signature_mismatch', tenantId: mailbox.tenantId });
      await recordErrorEvent(system, {
        fingerprint: 'webhook.signature:graph',
        tenantId: mailbox.tenantId,
        traceId: null,
        service: 'web',
        kind: 'webhook.signature',
        message: 'Graph notification with a wrong clientState',
        context: { subscriptionId: n.data.subscriptionId },
      });
      continue;
    }
    // A new trace per notification, in the mailbox's tenant (one request may carry several tenants).
    await runWithContext({ traceId: newTraceId(), tenantId: mailbox.tenantId }, () =>
      queue().send(
        'mail.sync',
        { mailboxId: mailbox.mailboxId, notification: n.data },
        { singletonKey: `mail.sync:${mailbox.mailboxId}`, singletonSeconds: 10 },
      ),
    );
  }
  // Graph retries anything but 2xx; refused notifications are not worth a retry.
  return new Response(null, { status: 202 });
});
