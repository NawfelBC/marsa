'use server';

import { asOperator, demoAdminRepo, forTenant, opsRepo, systemContext } from '@marsa/db';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { kioskSecret } from '@/lib/kiosk';
import { signKioskToken } from '@/lib/kiosk-token-core';
import { clock, db, env } from '@/lib/server';
import { simulateInbound } from '@/lib/simulator-inbound';
import { requireOperator } from '@/lib/session';

// The simulator's controls (09 §3.4, §3.8): type as a contact (through the same inbound path real
// WhatsApp uses) and "Send brief now". Demo tenants only, operators only, every use audited.

export interface SimState {
  error: string | null;
  done?: string;
}

/** The operator and the demo tenant the form names, or null when it is not a demo tenant. */
async function demoTenant(tenantId: unknown) {
  const operator = await requireOperator();
  const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
  const parsed = z.uuid().safeParse(tenantId);
  if (!parsed.success) return null;
  const tenant = (await opsRepo.listTenantsForOps(op)).find((t) => t.id === parsed.data && t.isDemo);
  return tenant ? { operator, op, tenant } : null;
}

export const simulateInboundAction = tracedAction(
  async (_prev: SimState, formData: FormData): Promise<SimState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx) return { error: 'The simulator works for demo tenants only.' };
    const scope = forTenant(db(), systemContext(ctx.tenant.id, currentTraceId()));
    const sent = await simulateInbound(scope, formData);
    if (sent.error !== null) return { error: sent.error };
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'demo.whatsapp_inbound',
      summary: `${ctx.operator.name} sent a simulated WhatsApp message from ${sent.number}`,
      details: { route: sent.route },
    });
    revalidatePath('/ops/demo/whatsapp');
    return {
      error: null,
      done: sent.route === 'owner_reply' ? 'The Chief of Staff is reading it.' : 'Received.',
    };
  },
);

export interface KioskState {
  error: string | null;
  link?: string;
  revoked?: boolean;
}

/** A kiosk link for the phone handed to the owner (09 §3.8): one demo tenant, valid for 12 hours, audited. */
export const createKioskLinkAction = tracedAction(
  async (_prev: KioskState, formData: FormData): Promise<KioskState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx) return { error: 'Kiosk links are for demo tenants only.' };
    const token = signKioskToken(
      { tenantId: ctx.tenant.id, operatorId: ctx.operator.id },
      kioskSecret(),
      clock.now().getTime(),
    );
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'demo.kiosk_link',
      summary: `${ctx.operator.name} made a 12-hour WhatsApp kiosk link`,
    });
    return { error: null, link: `${env().APP_URL}/demo/whatsapp?k=${encodeURIComponent(token)}` };
  },
);

export const sendBriefNowAction = tracedAction(
  async (_prev: SimState, formData: FormData): Promise<SimState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx) return { error: 'Send brief now works for demo tenants only.' };
    // The job's tenant comes from the context (never from the payload).
    await runWithContext({ tenantId: ctx.tenant.id }, () =>
      queue().send('brief.compose_and_send', { demoNow: true }),
    );
    await opsRepo.writeOperatorAudit(ctx.op, {
      tenantId: ctx.tenant.id,
      action: 'demo.brief_now',
      summary: `${ctx.operator.name} asked for the morning brief now (once-a-day guard ignored)`,
    });
    revalidatePath('/ops/demo/whatsapp');
    return { error: null, done: 'The Chief of Staff is writing the brief.' };
  },
);

/** "Revoke kiosk links" (09 §3.8): the phone handed over loses access; make a new link for the next demo. */
export const revokeKioskLinksAction = tracedAction(
  async (_prev: KioskState, formData: FormData): Promise<KioskState> => {
    const ctx = await demoTenant(formData.get('tenantId'));
    if (!ctx || !(await demoAdminRepo.revokeKioskLinks(ctx.op, ctx.tenant.id)))
      return { error: 'Kiosk links are for demo tenants only.' };
    return { error: null, revoked: true };
  },
);
