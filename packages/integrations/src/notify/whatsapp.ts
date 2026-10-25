import { messagesRepo, type TenantDb } from '@marsa/db';
import { WhatsAppSimulatorAdapter } from '../outbound/demo';
import type { OutboundEnv } from '../outbound/factory';
import type { WhatsAppSender } from '../outbound/types';
import { WhatsAppCloudAdapter } from '../outbound/whatsapp-cloud';
import { decryptCredentials } from '../secrets';

// The tenant's WhatsApp number for internal sends only (D4): the owner's brief and replies to the
// owner, to users of the tenant through internalNotify. External WhatsApp goes through the executor.

export async function internalWhatsApp(deps: {
  scope: TenantDb;
  isDemo: boolean;
  env: Pick<OutboundEnv, 'ENCRYPTION_KEY'>;
  now: () => Date;
}): Promise<WhatsAppSender | null> {
  const all = await messagesRepo.connectionsOf(deps.scope, ['whatsapp_simulator', 'whatsapp']);
  const connected = all.filter((c) => c.status === 'connected');
  if (deps.isDemo) {
    const sim = connected.find((c) => c.kind === 'whatsapp_simulator');
    if (!sim) return null;
    const from = typeof sim.config.phoneNumber === 'string' ? sim.config.phoneNumber : null;
    return new WhatsAppSimulatorAdapter(deps.scope, sim.id, from, deps.now);
  }
  const wa = connected.find((c) => c.kind === 'whatsapp');
  if (!wa?.credentialsEncrypted || !deps.env.ENCRYPTION_KEY || typeof wa.config.phoneNumberId !== 'string') {
    return null;
  }
  let creds: Record<string, unknown>;
  try {
    creds = decryptCredentials(deps.env.ENCRYPTION_KEY, wa.credentialsEncrypted);
  } catch {
    return null;
  }
  return typeof creds.accessToken === 'string'
    ? new WhatsAppCloudAdapter({ phoneNumberId: wa.config.phoneNumberId, accessToken: creds.accessToken })
    : null;
}
