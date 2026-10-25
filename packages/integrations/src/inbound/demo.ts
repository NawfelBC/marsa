import { messagesRepo, type TenantDb } from '@marsa/db';
import type { FileStorage } from '../storage/types';
import { ingestEmail } from './ingest';
import type { InboundEmail } from './types';

// The demo inbox (04 §8, 09 §3.3): demo scenarios deliver their emails through the same ingestion as a
// real mailbox, into the demo tenant's `demo_email` connection; the caller then queues message.received
// exactly as mail.sync does.

export async function deliverDemoEmail(
  deps: { scope: TenantDb; storage: FileStorage },
  email: InboundEmail,
): Promise<{ id: string; created: boolean; duplicate: boolean; status: string } | null> {
  const [connection] = await messagesRepo.connectionsOf(deps.scope, ['demo_email']);
  if (!connection) return null;
  return ingestEmail(deps, { connectionId: connection.id, mailboxId: null }, email);
}
