import { and, eq, sql } from 'drizzle-orm';
import { unwrap, type SystemDb } from '../scope';
import { connections } from '../schema';

// The WhatsApp Cloud webhook names the business number (its phone number id), not a tenant: the
// connection that registered it says which tenant the message belongs to.

export async function connectionByPhoneNumberId(system: SystemDb, phoneNumberId: string) {
  // cross-tenant: the webhook finds the tenant from the number the customer wrote to.
  const rows = await unwrap(system)
    .select({
      id: connections.id,
      tenantId: connections.tenantId,
      config: connections.config,
      credentialsEncrypted: connections.credentialsEncrypted,
    })
    .from(connections)
    .where(
      and(
        eq(connections.kind, 'whatsapp'),
        eq(connections.status, 'connected'),
        sql`${connections.config} ->> 'phoneNumberId' = ${phoneNumberId}`,
      ),
    )
    .limit(2);
  // Two companies on one number (set up before numbers were checked): route to neither, never guess.
  return rows.length === 1 ? rows[0]! : null;
}
