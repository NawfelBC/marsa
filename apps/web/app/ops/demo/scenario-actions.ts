'use server';

import { randomUUID } from 'node:crypto';
import { priceTenderFile } from '@marsa/crew';
import {
  asOperator,
  demoAdminRepo,
  forTenant,
  inboxRepo,
  messagesRepo,
  opsRepo,
  organizationsRepo,
  systemContext,
  tenantsRepo,
  type TenantDb,
} from '@marsa/db';
import { localDateString } from '@marsa/core/time';
import { DEMO_MAILBOXES, renderDemoText, scenarioByKey, type DemoScenario } from '@marsa/fixtures';
import { deliverDemoEmail, type InboundEmail } from '@marsa/integrations';
import { currentTraceId, runWithContext } from '@marsa/observability';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { aiRuntime } from '@/lib/ai';
import { fixtureFile } from '@/lib/fixture-files';
import { queue } from '@/lib/queue';
import { tracedAction } from '@/lib/request-context';
import { clock, db, env, logger, notifier, storage } from '@/lib/server';
import { requireOperator } from '@/lib/session';
import { receiveWhatsApp } from '@/lib/whatsapp-inbound';

// Demo scenarios (09 §3.3): each click injects its input through the door real data uses (the demo
// mailbox, the WhatsApp simulator's inbound path), so the real pipeline runs. Every run has its own
// external ids (a scenario can run several times), and the click is audited with the run id: the
// status on /ops/demo follows what the crew writes on that trace.

export interface ScenarioState {
  error: string | null;
  done?: string;
}

const Input = z.object({
  tenantId: z.uuid(),
  key: z.string().min(1).max(40),
  step: z.enum(['1', '2']).default('1'),
  runId: z.uuid().optional(),
});

type Ctx = {
  op: ReturnType<typeof asOperator>;
  operatorName: string;
  scope: TenantDb;
  tenantId: string;
  now: Date;
  timeZone: string;
};

export const runScenarioAction = tracedAction(
  async (_prev: ScenarioState, formData: FormData): Promise<ScenarioState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const parsed = Input.safeParse({
      tenantId: formData.get('tenantId'),
      key: formData.get('key'),
      step: formData.get('step') ?? undefined,
      runId: formData.get('runId') || undefined,
    });
    if (!parsed.success) return { error: 'Choose a scenario.' };
    const def = scenarioByKey(parsed.data.key);
    if (!def || def.open) return { error: 'This scenario cannot be run from here.' };
    const listed = (await opsRepo.listTenantsForOps(op)).find(
      (t) => t.id === parsed.data.tenantId && t.isDemo,
    );
    if (!listed) return { error: 'Scenarios run on demo tenants only.' };
    const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
    const tenant = await tenantsRepo.getTenant(scope);
    if (def.full && tenant.package !== 'full') return { error: 'This scenario needs the Full package.' };
    const ctx: Ctx = {
      op,
      operatorName: operator.name,
      scope,
      tenantId: listed.id,
      now: await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW),
      timeZone: tenant.timezone,
    };
    const step = Number(parsed.data.step);
    const runId = step === 1 ? randomUUID() : parsed.data.runId;
    if (!runId) return { error: 'Run the scenario first.' };
    const record = (messageId: string | null) =>
      opsRepo.writeOperatorAudit(op, {
        tenantId: listed.id,
        action: 'demo.scenario',
        summary: `${operator.name} ran demo scenario ${def.number} (${def.title})${step > 1 ? `: ${def.followUp?.label}` : ''}`,
        details: { key: def.key, runId, step, messageId },
      });
    if (step > 1) {
      // The second step claims itself first: of two clicks (a double click, a second window) only the
      // earliest claim goes on, so YES is never sent twice and the tender never priced twice.
      const run = (await demoAdminRepo.scenarioRuns(op, listed.id)).find(
        (s) => s.runId === runId && s.step === 1,
      );
      if (!run || run.key !== def.key) return { error: 'Run the scenario first.' };
      const claimId = await record(null);
      const claims = (await demoAdminRepo.scenarioRuns(op, listed.id))
        .filter((s) => s.runId === runId && s.step > 1)
        .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
      if (claims[0]?.id !== claimId) return { error: 'This step was already taken.' };
    }
    const outcome = step === 1 ? await firstStep(ctx, def, runId) : await followUp(ctx, def, runId);
    if (outcome.error) return outcome;
    if (step === 1) await record(outcome.messageId ?? null);
    revalidatePath('/ops/demo');
    return { error: null, done: outcome.done };
  },
);

type StepOutcome = ScenarioState & { messageId?: string | null };

async function firstStep(ctx: Ctx, def: DemoScenario, runId: string): Promise<StepOutcome> {
  if (def.whatsapp) return whatsapp(ctx, def.whatsapp.from, def.whatsapp.text, runId);
  if (!def.email) return { error: 'This scenario has nothing to send.' };
  const e = def.email;
  const attachments: InboundEmail['attachments'] = [];
  for (const a of e.attachments) {
    const bytes = fixtureFile(a.file);
    if (!bytes) return { error: `${a.filename} is missing: run pnpm --filter @marsa/fixtures scenarios.` };
    attachments.push({
      id: null,
      filename: a.filename,
      contentType: a.contentType,
      sizeBytes: bytes.byteLength,
      isInline: false,
      contentId: null,
      bytes,
    });
  }
  const to = DEMO_MAILBOXES.find((m) => m.purpose === e.mailbox)?.address ?? DEMO_MAILBOXES[0].address;
  const stored = await deliverDemoEmail(
    { scope: ctx.scope, storage: storage() },
    {
      externalId: `demo-scenario:${def.key}:${runId}`,
      internetMessageId: `<scenario-${runId}@demo.marsa.local>`,
      threadExternalId: null,
      from: { address: e.fromAddress, name: e.fromName },
      to: [to],
      cc: [],
      // `{{day+5}}` in a scenario's text is a date after the demo's today (B259): it moves with a reset.
      subject: renderDemoText(e.subject, localDateString(ctx.now, ctx.timeZone)),
      bodyText: renderDemoText(e.bodyText, localDateString(ctx.now, ctx.timeZone)),
      bodyHtml: null,
      receivedAt: ctx.now,
      headers: {},
      attachments,
      raw: null,
    },
  );
  if (!stored) return { error: 'The demo mailbox is not connected for this tenant.' };
  // As the mailbox sync does: the Operations Coordinator picks it up, on this run's trace.
  if (stored.status === 'new')
    await runWithContext({ tenantId: ctx.tenantId }, () =>
      queue().send(
        'message.received',
        { messageId: stored.id },
        { singletonKey: `message:${stored.id}`, singletonSeconds: 300 },
      ),
    );
  return { error: null, done: `Sent to ${to}.`, messageId: stored.id };
}

async function whatsapp(ctx: Ctx, from: string, text: string, runId: string): Promise<StepOutcome> {
  const [sim] = (await messagesRepo.connectionsOf(ctx.scope, ['whatsapp_simulator'])).filter(
    (c) => c.status === 'connected',
  );
  if (!sim) return { error: 'The WhatsApp simulator is not connected for this tenant.' };
  await receiveWhatsApp(ctx.scope, {
    connectionId: sim.id,
    externalId: `sim-in:scenario:${runId}:${text.length}:${ctx.now.getTime()}`,
    from,
    fromName: null,
    to: typeof sim.config.phoneNumber === 'string' ? sim.config.phoneNumber : '',
    text,
    receivedAt: ctx.now,
  });
  return { error: null, done: `“${text}” sent from ${from}.`, messageId: null };
}

async function followUp(ctx: Ctx, def: DemoScenario, runId: string): Promise<StepOutcome> {
  const steps = (await demoAdminRepo.scenarioRuns(ctx.op, ctx.tenantId)).filter((s) => s.runId === runId);
  const first = steps.find((s) => s.step === 1);
  if (!first || first.key !== def.key) return { error: 'Run the scenario first.' };
  if (def.followUp?.kind === 'owner_yes' && def.whatsapp)
    return whatsapp(ctx, def.whatsapp.from, 'YES', runId);
  if (def.followUp?.kind !== 'start_tender' || !first.messageId) return { error: 'Nothing to do next.' };
  // "Start tender" on the email, with the suggested columns confirmed as a person would.
  const message = await inboxRepo.getForProcessing(ctx.scope, first.messageId);
  const file = message?.attachments.find((a) => /\.xlsx$/i.test(a.filename));
  if (!message || !file) return { error: 'The tender workbook is not on the email.' };
  const org = message.organizationId
    ? await organizationsRepo.getOrganization(ctx.scope, message.organizationId)
    : null;
  const [rules, tenant] = await Promise.all([
    tenantsRepo.getRules(ctx.scope),
    tenantsRepo.getTenant(ctx.scope),
  ]);
  const priced = await priceTenderFile(
    {
      scope: ctx.scope,
      ai: aiRuntime(),
      notifier: notifier(),
      storage: storage(),
      rules,
      now: ctx.now,
      timeZone: tenant.timezone,
      log: logger(),
    },
    {
      name: file.filename.replace(/\.xlsx$/i, '').slice(0, 160),
      customerId: org && (org.kind === 'customer' || org.roles.includes('customer')) ? org.id : null,
      fileId: file.id,
      deadlineAt: null,
    },
  );
  return {
    error: null,
    done:
      priced.kind === 'priced'
        ? `Tender priced: ${priced.priced} of ${priced.lanes} lanes, ${priced.gaps} gaps.`
        : 'The tender could not be priced: open it in Tenders.',
    messageId: first.messageId,
  };
}

const OwnRfq = z.object({
  tenantId: z.uuid(),
  customerId: z.uuid({ message: 'Choose who it comes from' }),
  subject: z.string().trim().max(200),
  text: z
    .string()
    .trim()
    .min(20, 'Paste the request: at least a line with the lane and the cargo')
    .max(8_000),
});

/**
 * "Try your own RFQ" (M15, B259): a prospect's real request pasted during a meeting comes in as an email
 * from a demo customer, through the demo mailbox like every scenario, so the whole pipeline runs on it
 * (live AI). Suppliers' replies to it are written by code and badged "Simulated reply"; nothing is sent.
 */
export const tryOwnRfqAction = tracedAction(
  async (_prev: ScenarioState, formData: FormData): Promise<ScenarioState> => {
    const operator = await requireOperator();
    const op = asOperator(db(), { userId: operator.id, role: operator.role }, currentTraceId());
    const parsed = OwnRfq.safeParse({
      tenantId: formData.get('tenantId'),
      customerId: formData.get('customerId'),
      subject: formData.get('subject') ?? '',
      text: formData.get('text') ?? '',
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the request.' };
    const listed = (await opsRepo.listTenantsForOps(op)).find(
      (t) => t.id === parsed.data.tenantId && t.isDemo,
    );
    if (!listed) return { error: 'Your own RFQ runs on demo tenants only.' };
    const scope = forTenant(db(), systemContext(listed.id, currentTraceId()));
    const customer = await organizationsRepo.getOrganization(scope, parsed.data.customerId);
    if (!customer || customer.kind !== 'customer' || !customer.emails[0])
      return { error: 'Choose a demo customer with an email address.' };
    const now = await tenantsRepo.businessNow(scope, clock.now(), env().APP_NOW);
    const runId = randomUUID();
    const to = DEMO_MAILBOXES.find((m) => m.purpose === 'quotes')?.address ?? DEMO_MAILBOXES[0].address;
    const stored = await deliverDemoEmail(
      { scope, storage: storage() },
      {
        externalId: `demo-own-rfq:${runId}`,
        internetMessageId: `<own-rfq-${runId}@demo.marsa.local>`,
        threadExternalId: null,
        from: { address: customer.emails[0], name: customer.name },
        to: [to],
        cc: [],
        subject: parsed.data.subject || 'Request for quotation',
        bodyText: parsed.data.text,
        bodyHtml: null,
        receivedAt: now,
        headers: {},
        attachments: [],
        raw: null,
      },
    );
    if (!stored) return { error: 'The demo mailbox is not connected for this tenant.' };
    if (stored.status === 'new')
      await runWithContext({ tenantId: listed.id }, () =>
        queue().send(
          'message.received',
          { messageId: stored.id },
          { singletonKey: `message:${stored.id}`, singletonSeconds: 300 },
        ),
      );
    await opsRepo.writeOperatorAudit(op, {
      tenantId: listed.id,
      action: 'demo.own_rfq',
      summary: `${operator.name} pasted an RFQ into the demo (from ${customer.name})`,
      details: { messageId: stored.id, runId },
    });
    revalidatePath('/ops/demo');
    return {
      error: null,
      done: `In the quotes inbox as from ${customer.name}. Open Quotes: if a rate exists it is priced, else suppliers are asked (or use “Get fresh rates”).`,
    };
  },
);
