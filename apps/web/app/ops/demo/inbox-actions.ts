'use server';

import { DEMO_INBOX_OPEN_HOURS, parseExtraSenders } from '@marsa/core/demo-inbox';
import { asOperator, forTenant, forwardingRepo, opsRepo, systemContext } from '@marsa/db';
import { currentTraceId } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { clock, db, env } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import type { DemoState } from './actions';

// The live demo inbox (B280) on /ops/demo: open it to guests for two hours (it then closes by itself),
// close it, and the extra senders that are always allowed and survive "Reset demo". Demo tenants only:
// the tenant must be a demo company and own the alias, or nothing changes.

async function demoAlias(tenantId: unknown) {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const parsed = z.uuid().safeParse(tenantId);
  if (!parsed.success) return null;
  const tenant = (await opsRepo.listTenantsForOps(op)).find((t) => t.id === parsed.data && t.isDemo);
  if (!tenant) return null;
  const view = await forwardingRepo.settingsView(forTenant(db(), systemContext(tenant.id, currentTraceId())));
  return view?.address ? { op, tenantId: tenant.id, alias: view.address } : null;
}

const NOT_DEMO = 'The demo inbox works for a demo company with a forwarding address only.';

export const openDemoInboxAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const d = await demoAlias(formData.get('tenantId'));
    if (!d) return { error: NOT_DEMO };
    const now = clock.now();
    const until = new Date(now.getTime() + DEMO_INBOX_OPEN_HOURS * 3_600_000);
    await forwardingRepo.setDemoInboxOpen(d.op, { tenantId: d.tenantId, alias: d.alias, until, at: now });
    // Start reading at once; the reader then reads every few seconds while the inbox is open.
    const configured = !!env().FORWARDING_IMAP_USER && !!env().FORWARDING_IMAP_PASSWORD;
    if (configured) await queue().send('forwarding.sync', {});
    revalidatePath('/ops/demo');
    return {
      error: null,
      done: configured
        ? `Open to guests for ${DEMO_INBOX_OPEN_HOURS} hours.`
        : `Open for ${DEMO_INBOX_OPEN_HOURS} hours, but this server reads no mailbox (FORWARDING_IMAP_* not set).`,
    };
  },
);

export const closeDemoInboxAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const d = await demoAlias(formData.get('tenantId'));
    if (!d) return { error: NOT_DEMO };
    await forwardingRepo.setDemoInboxOpen(d.op, {
      tenantId: d.tenantId,
      alias: d.alias,
      until: null,
      at: clock.now(),
    });
    revalidatePath('/ops/demo');
    return { error: null, done: 'Closed: only the allowed senders get in.' };
  },
);

export const saveExtraSendersAction = tracedAction(
  async (_prev: DemoState, formData: FormData): Promise<DemoState> => {
    const d = await demoAlias(formData.get('tenantId'));
    if (!d) return { error: NOT_DEMO };
    const text = formData.get('senders');
    if (typeof text !== 'string' || text.length > 10_000) return { error: 'The list is too long.' };
    const parsed = parseExtraSenders(text);
    if (!parsed.ok) return { error: parsed.error };
    await forwardingRepo.setDemoExtraSenders(d.op, {
      tenantId: d.tenantId,
      alias: d.alias,
      addresses: parsed.addresses,
      domains: parsed.domains,
      at: clock.now(),
    });
    revalidatePath('/ops/demo');
    const n = parsed.addresses.length + parsed.domains.length;
    return {
      error: null,
      done: n === 0 ? 'No extra senders.' : `Saved ${n} extra ${n === 1 ? 'sender' : 'senders'}.`,
    };
  },
);
