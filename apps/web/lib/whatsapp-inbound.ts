import 'server-only';
import { filesRepo, inboxRepo, messagesRepo, usersRepo, type TenantDb } from '@marsa/db';
import { samePhone } from '@marsa/core/inbound';
import { runWithContext } from '@marsa/observability';
import { queue } from './queue';

// Inbound WhatsApp to the tenant's number (the simulator now, the Cloud webhook later): stored once by
// its provider id, then routed. A message from one of the tenant's own users is a reply to the morning
// brief (02 §3.5, D6) and goes to the Chief of Staff; anything else goes to the Customer Service Officer.

export interface InboundWhatsApp {
  connectionId: string;
  /** The provider's message id: a repeat delivery is stored once and routed once. */
  externalId: string;
  from: string;
  fromName: string | null;
  to: string;
  /** The caption, or empty for a photo, document or voice note on its own. */
  text: string;
  receivedAt: Date;
  /** Files the provider delivered with it, already in storage (a photo of a document, a voice note). */
  media?: inboxRepo.StoredAttachment[];
}

export type InboundRoute = 'owner_reply' | 'customer' | 'duplicate';

export async function receiveWhatsApp(scope: TenantDb, input: InboundWhatsApp): Promise<InboundRoute> {
  const stored = await inboxRepo.storeInbound(
    scope,
    {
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
    },
    input.media ?? [],
  );
  if (!stored.created) return 'duplicate';
  const user = (await usersRepo.listUsers(scope)).find(
    (u) => u.isActive && u.role !== 'operator' && samePhone(u.whatsappPhone, input.from),
  );
  if (!user) {
    // A photo or document from a customer is read like an emailed one (02 §3.9 edge case: an image of
    // a document goes to the Documentation Officer); a voice note stays with the conversation.
    const papers = input.media?.length
      ? (await filesRepo.filesOfMessage(scope, stored.id)).filter((f) => !f.mimeType.startsWith('audio/'))
      : [];
    for (const file of papers) {
      await runWithContext({ tenantId: scope.tenantId, traceId: scope.ctx.traceId }, () =>
        queue().send('document.extract', { messageId: stored.id, fileId: file.id }),
      );
    }
    // The Customer Service Officer answers after 20 seconds of quiet, so a burst gets one reply (02 §3.9).
    await runWithContext({ tenantId: scope.tenantId, traceId: scope.ctx.traceId }, () =>
      queue().send('concierge.reply', { messageId: stored.id }, { startAfterSeconds: 21 }),
    );
    return 'customer';
  }
  // The job's tenant comes from the context (never from the payload).
  await runWithContext({ tenantId: scope.tenantId, traceId: scope.ctx.traceId }, () =>
    queue().send('brief.owner_reply', { userId: user.id, text: input.text }),
  );
  await messagesRepo.markHandled(scope, stored.id, `${user.salutation ?? user.name} replied to the brief`);
  return 'owner_reply';
}
