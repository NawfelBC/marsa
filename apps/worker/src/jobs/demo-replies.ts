import { deliverSupplierReply, planSupplierReplies, type ReplyPace } from '@marsa/crew';
import { localDateString } from '@marsa/core/time';
import { forTenant, rateRequestsRepo, systemContext, tenantsRepo, type Db } from '@marsa/db';
import {
  ALL_DEMO_ORGANIZATIONS,
  DEMO_MAILBOXES,
  renderDemoText,
  replyScenarioOf,
  SUPPLIER_REPLY_SCRIPTS,
} from '@marsa/fixtures';
import type { FileStorage } from '@marsa/integrations';
import type { JobName } from '@marsa/jobs';
import type { Clock } from '@marsa/core/clock';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// Supplier replies in a demo company (M15, B259): `demo.supplier_replies` plans them once a batch of rate
// requests is "sent" (to the demo outbox), and `demo.deliver_reply` drops each into the demo inbox at its
// time, where the Operations Coordinator and the Procurement Officer read it like any email. Demo
// companies only: a real company's suppliers answer by themselves.

export const DEMO_REPLIES_JOB = 'demo.supplier_replies' satisfies JobName;
export const DEMO_DELIVER_REPLY_JOB = 'demo.deliver_reply' satisfies JobName;

export interface DemoRepliesDeps {
  db: Db;
  clock: Clock;
  log: Logger;
  storage: FileStorage;
  send: (
    job: JobName,
    payload: Record<string, unknown>,
    options: { startAfterSeconds?: number; singletonKey?: string; singletonSeconds?: number },
  ) => Promise<unknown>;
  appNow?: string | undefined;
}

const PlanPayload = z.object({ tenantId: z.uuid(), traceId: z.string(), rateRequestId: z.uuid() });

/** The demo's reply pace (/ops/demo): normal (1–3 minutes), fast (a quarter of that) or off. */
export function demoReplyPace(aiConfig: Record<string, unknown>): ReplyPace {
  const v = aiConfig.demoReplies;
  return v === 'fast' || v === 'off' ? v : 'normal';
}

export function demoSupplierRepliesJob(deps: DemoRepliesDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = PlanPayload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'procurement_officer'));
    const tenant = await tenantsRepo.getTenant(scope);
    if (!tenant.isDemo) return;
    const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
    const today = localDateString(now, tenant.timezone);
    const request = await rateRequestsRepo.requestByIdWithQuote(scope, data.rateRequestId);
    if (!request) return;
    const scenario = replyScenarioOf({
      mode: (request.lane.mode as string | null) ?? null,
      originCode: (request.lane.originCode as string | null) ?? null,
      destinationCode: (request.lane.destinationCode as string | null) ?? null,
    });
    const nameOf = (key: string) => ALL_DEMO_ORGANIZATIONS.find((o) => o.key === key)?.name ?? key;
    const plan = await planSupplierReplies(scope, {
      rateRequestId: request.id,
      scripts: SUPPLIER_REPLY_SCRIPTS.filter((s) => s.scenario === scenario).map((s) => ({
        supplierName: nameOf(s.supplier),
        afterSeconds: s.afterSeconds,
        channel: s.channel,
        body: s.body,
        ...(s.attachment ? { attachment: s.attachment } : {}),
      })),
      pace: demoReplyPace(tenant.aiConfig as Record<string, unknown>),
      today,
      render: (text) => renderDemoText(text, today),
    });
    for (const p of plan.filter((x) => x.channel === 'email')) {
      await deps.send(
        DEMO_DELIVER_REPLY_JOB,
        {
          tenantId: data.tenantId,
          traceId: data.traceId,
          rateRequestId: request.id,
          partnerId: p.partnerId,
          body: p.body,
          attachment: p.attachment,
        },
        {
          startAfterSeconds: Math.max(1, p.afterSeconds),
          singletonKey: `demo-reply:${request.id}:${p.partnerId}`,
        },
      );
    }
    deps.log.info({
      event: 'demo.replies_planned',
      rateRequestId: request.id,
      emails: plan.filter((p) => p.channel === 'email').length,
      whatsapp: plan.filter((p) => p.channel === 'whatsapp').map((p) => p.partnerName),
      silent: plan.filter((p) => p.channel === 'silent').map((p) => p.partnerName),
    });
  };
}

const Attachment = z.object({
  kind: z.enum(['pdf', 'xlsx']),
  filename: z.string(),
  title: z.string().optional(),
  lines: z.array(z.string()).optional(),
  preamble: z.array(z.string()).optional(),
  header: z.array(z.string()).optional(),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
});
const DeliverPayload = z.object({
  tenantId: z.uuid(),
  traceId: z.string(),
  rateRequestId: z.uuid(),
  partnerId: z.uuid(),
  body: z.string(),
  attachment: Attachment.nullable(),
});

export function demoDeliverReplyJob(deps: DemoRepliesDeps) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = DeliverPayload.parse(job.data);
    const scope = forTenant(deps.db, systemContext(data.tenantId, data.traceId, 'procurement_officer'));
    // Simulated mail only ever lands in a demo company's inbox.
    if (!(await tenantsRepo.getTenant(scope)).isDemo) return;
    const now = await tenantsRepo.businessNow(scope, deps.clock.now(), deps.appNow);
    const to = DEMO_MAILBOXES.find((m) => m.purpose === 'quotes')?.address ?? DEMO_MAILBOXES[0].address;
    const stored = await deliverSupplierReply(
      { scope, storage: deps.storage, now },
      {
        rateRequestId: data.rateRequestId,
        partnerId: data.partnerId,
        body: data.body,
        attachment: data.attachment
          ? {
              kind: data.attachment.kind,
              filename: data.attachment.filename,
              ...(data.attachment.title ? { title: data.attachment.title } : {}),
              ...(data.attachment.lines ? { lines: data.attachment.lines } : {}),
              ...(data.attachment.preamble ? { preamble: data.attachment.preamble } : {}),
              ...(data.attachment.header ? { header: data.attachment.header } : {}),
              ...(data.attachment.rows ? { rows: data.attachment.rows } : {}),
            }
          : null,
        to,
      },
    );
    // As the mailbox sync does: the Operations Coordinator reads it next.
    if (stored?.status === 'new')
      await deps.send(
        'message.received' satisfies JobName,
        { tenantId: data.tenantId, traceId: data.traceId, messageId: stored.id },
        { singletonKey: `message:${stored.id}`, singletonSeconds: 300 },
      );
    deps.log.info({
      event: 'demo.reply_delivered',
      rateRequestId: data.rateRequestId,
      messageId: stored?.id ?? null,
    });
  };
}
