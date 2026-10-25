import 'server-only';
import { inboxRepo, messagesRepo, usersRepo, type TenantDb } from '@marsa/db';
import { samePhone } from '@marsa/core/inbound';
import { runWithContext } from '@marsa/observability';
import { queue } from './queue';

// Inbound WhatsApp to the tenant's number (the simulator now, the Cloud webhook later): stored once by
// its provider id, then routed. A message from one of the tenant's own users is a reply to the morning
// brief (02 §3.5, D6) and goes to the Chief of Staff; anything else waits as a new message for the
// Customer Service Officer.

export interface InboundWhatsApp {
  connectionId: string;
  /** The provider's message id: a repeat delivery is stored once and routed once. */
  externalId: string;
  from: string;
  fromName: string | null;
  to: string;
  text: string;
  receivedAt: Date;
}

export type InboundRoute = 'owner_reply' | 'customer' | 'duplicate';

export async function receiveWhatsApp(scope: TenantDb, input: InboundWhatsApp): Promise<InboundRoute> {
  const stored = await inboxRepo.storeInbound(scope, {
    connectionId: input.connectionId,
    mailboxId: null,
    channel: 'whatsapp',
    externalId: input.externalId,
    internetMessageId: null,
    threadExternalId: null,
    fromAddress: input.from,
    fromName: input.fromName,
    to: [input.to],
    cc: [],
    subject: null,
    bodyText: input.text,
    bodyHtmlSanitized: null,
    receivedAt: input.receivedAt,
    headers: {},
    rawStorageKey: null,
  });
  if (!stored.created) return 'duplicate';
  const user = (await usersRepo.listUsers(scope)).find(
    (u) => u.isActive && u.role !== 'operator' && samePhone(u.whatsappPhone, input.from),
  );
  if (!user) return 'customer';
  // The job's tenant comes from the context (never from the payload).
  await runWithContext({ tenantId: scope.tenantId, traceId: scope.ctx.traceId }, () =>
    queue().send('brief.owner_reply', { userId: user.id, text: input.text }),
  );
  await messagesRepo.markHandled(scope, stored.id, `${user.salutation ?? user.name} replied to the brief`);
  return 'owner_reply';
}
