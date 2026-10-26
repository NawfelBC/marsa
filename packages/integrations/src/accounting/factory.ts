import { messagesRepo, type TenantDb } from '@marsa/db';
import { decryptCredentials } from '../secrets';
import type { OutboundEnv } from '../outbound/factory';
import type { FileStorage } from '../storage/types';
import { DemoAccountingAdapter } from './demo';
import { ExportAccountingAdapter } from './export';
import type { AccountingAdapter } from './types';
import { ZohoBooksAdapter } from './zoho';

// The accounting system of one tenant, for the approval executor only (D4): the demo tenant gets the
// simulated Zoho Books; a tenant with Zoho Books connected gets the real one; everyone else gets the
// monthly export, which always works. A broken Zoho connection fails with "reconnect" instead of
// quietly exporting.

export async function createAccountingAdapter(deps: {
  scope: TenantDb;
  isDemo: boolean;
  env: Pick<OutboundEnv, 'ENCRYPTION_KEY'>;
  storage: FileStorage;
  now: () => Date;
}): Promise<{ adapter: AccountingAdapter | null; missing: string | null }> {
  if (deps.isDemo) return { adapter: new DemoAccountingAdapter(), missing: null };
  const [zoho] = await messagesRepo.connectionsOf(deps.scope, ['zoho_books']);
  if (!zoho || zoho.status === 'disconnected') {
    return {
      adapter: new ExportAccountingAdapter(deps.storage, deps.scope.tenantId, deps.now),
      missing: null,
    };
  }
  let creds: Record<string, unknown> | null = null;
  try {
    creds =
      zoho.credentialsEncrypted && deps.env.ENCRYPTION_KEY
        ? decryptCredentials(deps.env.ENCRYPTION_KEY, zoho.credentialsEncrypted)
        : null;
  } catch {
    creds = null;
  }
  const s = (k: string) => (typeof creds?.[k] === 'string' ? (creds[k] as string) : null);
  const organizationId = typeof zoho.config.organizationId === 'string' ? zoho.config.organizationId : null;
  if (
    zoho.status !== 'connected' ||
    !s('clientId') ||
    !s('clientSecret') ||
    !s('refreshToken') ||
    !organizationId
  ) {
    return {
      adapter: null,
      missing: 'Reconnect Zoho Books (Settings → Connections): its stored sign-in could not be used',
    };
  }
  return {
    adapter: new ZohoBooksAdapter({
      clientId: s('clientId')!,
      clientSecret: s('clientSecret')!,
      refreshToken: s('refreshToken')!,
      organizationId,
      dataCentre: typeof zoho.config.dataCentre === 'string' ? zoho.config.dataCentre : 'com',
    }),
    missing: null,
  };
}

/** What the screens call the tenant's accounting system ("posted to Zoho Books after approval"). */
export async function accountingLabel(scope: TenantDb, isDemo: boolean): Promise<string> {
  if (isDemo) return new DemoAccountingAdapter().label;
  const [zoho] = await messagesRepo.connectionsOf(scope, ['zoho_books']);
  return zoho && zoho.status !== 'disconnected' ? 'Zoho Books' : 'your accounting export';
}

/** The read side of the accounting system: balances only, nothing that posts (D4 keeps posting in the executor). */
export interface ReceivablesReader {
  readonly label: string;
  invoiceBalances: AccountingAdapter['invoiceBalances'];
}

/**
 * The Credit Controller's view of receivables (02 §3.11 step 1): reads balances, cannot post. Null when
 * the accounting system cannot be reached with its stored sign-in.
 */
export async function createReceivablesReader(
  deps: Parameters<typeof createAccountingAdapter>[0],
): Promise<ReceivablesReader | null> {
  const { adapter } = await createAccountingAdapter(deps);
  return adapter
    ? { label: adapter.label, invoiceBalances: (numbers) => adapter.invoiceBalances(numbers) }
    : null;
}
