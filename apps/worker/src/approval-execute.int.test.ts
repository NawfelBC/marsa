import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, asSystem, connect, forTenant, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { encryptCredentials, type InternalMessage, type Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { createLogger } from '@marsa/observability';
import { and, eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalExecuteJob } from './jobs/approval-execute';
import { approvalsRecoverJob } from './jobs/approvals-housekeeping';

// The approval executor (02 §2.5.3, 09): sends once, through the demo adapters for a demo tenant, and
// fails visibly when it cannot.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const clock = fixedClock(new Date());
const key = randomBytes(32).toString('base64');
const notified: InternalMessage[] = [];
const notifier: Notifier = { notify: async (m) => (notified.push(m), { emailed: [], notified: [] }) };
const env = {
  APP_ENV: 'test' as const,
  ENCRYPTION_KEY: key,
  EMAIL_DEMO_FORWARD: false,
  SMTP_HOST: undefined,
  SMTP_PORT: 1025,
  SMTP_USER: undefined,
  SMTP_PASSWORD: undefined,
  MAIL_FROM: undefined,
};
const storage = new FakeStorage();
const execute = approvalExecuteJob({
  db,
  env,
  storage,
  notifier,
  clock,
  log,
  retryLimit: 3,
});

async function tenant(options: {
  isDemo: boolean;
  demoEmail?: boolean;
  outlookCreds?: boolean;
  simulator?: boolean;
  forwarding?: boolean;
}) {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Exec ${suffix}`, slug: `exec-${suffix}`, refPrefix: 'EXE', isDemo: options.isDemo })
    .returning({ id: schema.tenants.id });
  const [owner] = await rawDb(db)
    .insert(schema.users)
    .values({ tenantId: t!.id, email: `owner-${suffix}@exec.test`, name: 'Owner Exec', role: 'owner' })
    .returning({ id: schema.users.id });
  if (options.demoEmail) {
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t!.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' });
  }
  if (options.forwarding) await addForwarding(t!.id, suffix);
  if (options.simulator) {
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t!.id, kind: 'whatsapp_simulator', status: 'connected', displayName: 'WhatsApp' });
  }
  if (options.outlookCreds) {
    await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId: t!.id,
        kind: 'outlook',
        status: 'connected',
        displayName: 'Outlook',
        config: { mailbox: 'ops@client.test' },
        credentialsEncrypted: encryptCredentials(key, { accessToken: 'real-token' }),
      });
  }
  const scope = forTenant(db, systemContext(t!.id, newTraceId()));
  return {
    id: t!.id,
    scope,
    owner: { id: owner!.id, name: 'Owner Exec', role: 'owner' as const, approvalLimitMinor: null },
  };
}

type T = Awaited<ReturnType<typeof tenant>>;

async function addForwarding(tenantId: string, suffix = newTraceId().slice(-8).toLowerCase()) {
  await rawDb(db)
    .insert(schema.connections)
    .values({
      tenantId,
      kind: 'forwarding',
      status: 'connected',
      displayName: 'Email forwarding',
      config: { address: `exec-${suffix}@usemarsa.test`, allowedSenderDomains: ['exec.test'] },
    });
}

async function approved(
  t: T,
  payload: Record<string, unknown> = {},
  kind: 'send_email' | 'link_message' = 'send_email',
) {
  const { id } = await approvalsRepo.createApproval(
    t.scope,
    {
      crewRoleKey: 'operations_coordinator',
      kind,
      title: 'Reply to Bluewave about KCS-10318',
      payload:
        kind === 'send_email'
          ? {
              message: {
                channel: 'email',
                to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
                subject: 'Documents for KCS-10318',
                body: 'Hi Sana, please send the packing list.',
              },
            }
          : payload,
      idempotencyKey: newTraceId(),
    },
    { rules: DEFAULT_RULES, now: clock.now() },
  );
  const decided = await approvalsRepo.approveApproval(t.scope, {
    id,
    user: t.owner,
    rules: DEFAULT_RULES,
    now: clock.now(),
    timeZone: 'Asia/Dubai',
  });
  expect(decided.ok).toBe(true);
  return id;
}

/** A customer's WhatsApp message `hoursAgo`, and our approved reply to it. */
async function approvedWhatsApp(t: T, hoursAgo: number, attach: boolean | number = false) {
  const phone = '+971501112233';
  const [conn] = await rawDb(db)
    .select({ id: schema.connections.id })
    .from(schema.connections)
    .where(and(eq(schema.connections.tenantId, t.id), eq(schema.connections.kind, 'whatsapp_simulator')));
  await rawDb(db)
    .insert(schema.messages)
    .values({
      tenantId: t.id,
      connectionId: conn!.id,
      channel: 'whatsapp',
      direction: 'inbound',
      externalId: `wa-${newTraceId()}`,
      fromAddress: phone,
      bodyText: 'Where is my reefer from Santos?',
      receivedAt: new Date(clock.now().getTime() - hoursAgo * 3_600_000),
    });
  const attachments: Array<{ fileId: string; filename: string }> = [];
  for (let n = 0; n < (attach === true ? 1 : Number(attach)); n++) {
    const storageKey = `${t.id}/whatsapp/${newTraceId()}.pdf`;
    await storage.put(storageKey, new Uint8Array([37, 80, 68, 70]), 'application/pdf');
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey,
        filename: n === 0 ? 'KCS-10301 invoice.pdf' : `KCS-10301 copy ${n + 1}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 4,
        sha256: newTraceId(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    attachments.push({
      fileId: file!.id,
      filename: n === 0 ? 'KCS-10301 invoice.pdf' : `KCS-10301 copy ${n + 1}.pdf`,
    });
  }
  const { id } = await approvalsRepo.createApproval(
    t.scope,
    {
      crewRoleKey: 'customer_service_officer',
      kind: 'send_whatsapp',
      title: 'WhatsApp reply to Daniel Costa',
      payload: {
        message: {
          channel: 'whatsapp',
          to: phone,
          contactId: null,
          body: 'KCS-10301 is in transit.\nETA Monday 2 November.',
          language: 'en',
          attachments,
        },
      },
      idempotencyKey: newTraceId(),
    },
    { rules: DEFAULT_RULES, now: clock.now() },
  );
  const decided = await approvalsRepo.approveApproval(t.scope, {
    id,
    user: t.owner,
    rules: DEFAULT_RULES,
    now: clock.now(),
    timeZone: 'Asia/Dubai',
  });
  expect(decided.ok).toBe(true);
  return id;
}

async function sentText(approvalId: string) {
  const [row] = await outbound(approvalId);
  expect(row).toMatchObject({ status: 'sent', adapter: 'whatsapp/simulator' });
  const [message] = await rawDb(db)
    .select({ body: schema.messages.bodyText })
    .from(schema.messages)
    .where(eq(schema.messages.id, row!.messageId!));
  return message!.body;
}

const job = (t: T, approvalId: string, retryCount = 0) =>
  ({
    id: newTraceId(),
    name: 'approval.execute',
    data: { approvalId, tenantId: t.id, traceId: newTraceId() },
    retryCount,
  }) as unknown as Job<unknown>;

const outbound = (approvalId: string) =>
  rawDb(db).select().from(schema.outboundMessages).where(eq(schema.outboundMessages.approvalId, approvalId));

describe('approval.execute', () => {
  describe('a tenant on email forwarding (B102)', () => {
    it('approving an email sends nothing: it is ready to send from their mailbox, and no adapter runs', async () => {
      const t = await tenant({ isDemo: false, forwarding: true });
      const id = await approved(t);
      expect(await approvalsRepo.getApproval(t.scope, id)).toMatchObject({
        status: 'copied',
        executionResult: { handSend: { reason: 'forwarding', sentAt: null } },
      });
      // Even if a job is queued for it, the executor does not touch a copied approval.
      await execute(job(t, id));
      expect(await outbound(id)).toEqual([]);
    });

    it('an email approved before forwarding was the only mailbox is never given to an email adapter', async () => {
      const t = await tenant({ isDemo: false });
      const id = await approved(t);
      expect((await approvalsRepo.getApproval(t.scope, id))?.status).toBe('approved');
      await addForwarding(t.id);
      await execute(job(t, id));
      expect(await outbound(id)).toEqual([]);
      const a = await approvalsRepo.getApproval(t.scope, id);
      expect(a).toMatchObject({ status: 'copied', executionResult: { handSend: { sentAt: null } } });
    });

    it('marking it sent records a manual send once and counts as executed', async () => {
      const t = await tenant({ isDemo: false, forwarding: true });
      const id = await approved(t);
      const user = { id: t.owner.id, name: t.owner.name };
      expect(await approvalsRepo.markHandSent(t.scope, { id, user, now: clock.now() })).toEqual({
        ok: true,
        repeat: false,
      });
      expect(await approvalsRepo.markHandSent(t.scope, { id, user, now: clock.now() })).toEqual({
        ok: true,
        repeat: true,
      });
      const a = await approvalsRepo.getApproval(t.scope, id);
      expect(a?.status).toBe('executed');
      expect(approvalsRepo.handSendOf(a?.executionResult)?.sentBy).toBe(t.owner.id);
      const audits = await rawDb(db)
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.subjectId, id), eq(schema.auditLog.action, 'approval.sent_by_hand')));
      expect(audits).toHaveLength(1);
      expect(await outbound(id)).toEqual([]);
    });

    it('a demo tenant with its demo mailbox and a forwarding alias still sends through the demo outbox', async () => {
      const t = await tenant({ isDemo: true, demoEmail: true, forwarding: true });
      const id = await approved(t);
      await execute(job(t, id));
      expect((await outbound(id)).map((r) => r.adapter)).toEqual(['email/demo']);
    });

    it('WhatsApp is unchanged for a forwarding tenant', async () => {
      const t = await tenant({ isDemo: true, simulator: true, forwarding: true });
      const id = await approvedWhatsApp(t, 2);
      await execute(job(t, id));
      expect(await sentText(id)).toContain('KCS-10301 is in transit.');
    });
  });

  it('sends through the demo outbox once, and a second run does nothing', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const id = await approved(t);
    await execute(job(t, id));
    await execute(job(t, id));
    const rows = await outbound(id);
    expect(rows.map((r) => [r.status, r.adapter, r.seq])).toEqual([['sent', 'email/demo', 0]]);
    const [message] = await rawDb(db)
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, rows[0]!.messageId!));
    expect(message).toMatchObject({
      direction: 'outbound',
      subject: 'Documents for KCS-10318',
      to: ['sana@bluewave-logistics.in'],
    });
    const a = await approvalsRepo.getApproval(t.scope, id);
    expect(a).toMatchObject({ status: 'executed', attempts: 1 });
    const [audit] = await rawDb(db)
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.subjectId, id), eq(schema.auditLog.action, 'approval.executed')));
    expect(audit).toMatchObject({ actorType: 'crew', actorRoleKey: 'operations_coordinator', feed: true });
  });

  it('a WhatsApp reply within 24 hours of the customer goes out as typed (02 §3.9 step 7)', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const id = await approvedWhatsApp(t, 2);
    await execute(job(t, id));
    expect(await sentText(id)).toBe('KCS-10301 is in transit.\nETA Monday 2 November.');
  });

  it('after 24 hours the approved template carries it, so a reply approved overnight still goes out', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const id = await approvedWhatsApp(t, 26);
    await execute(job(t, id));
    const body = await sentText(id);
    expect(body).toMatch(
      /^Hello, this is Exec \w+ with an update: KCS-10301 is in transit\. · ETA Monday 2 November\.$/,
    );
    expect((await approvalsRepo.getApproval(t.scope, id))?.status).toBe('executed');
  });

  it('a document copy goes with the text as its caption, inside the 24-hour window', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const id = await approvedWhatsApp(t, 2, true);
    await execute(job(t, id));
    expect(await sentText(id)).toBe(
      'KCS-10301 is in transit.\nETA Monday 2 November.\nAttached: KCS-10301 invoice.pdf',
    );
  });

  it('a document copy after 24 hours fails with a clear reason (no template carries a file)', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const id = await approvedWhatsApp(t, 26, true);
    await execute(job(t, id));
    const a = await approvalsRepo.getApproval(t.scope, id);
    expect(a?.status).toBe('failed');
    expect(a?.executionError).toMatch(/24-hour WhatsApp window has closed/);
    expect(await outbound(id)).toEqual([]);
  });

  it('two documents go as two WhatsApp messages, each recorded, the text as the first caption', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const id = await approvedWhatsApp(t, 1, 2);
    await execute(job(t, id));
    const rows = await outbound(id);
    expect(rows.map((r) => [r.seq, r.status])).toEqual([
      [0, 'sent'],
      [1, 'sent'],
    ]);
    expect((await approvalsRepo.getApproval(t.scope, id))?.status).toBe('executed');
  });

  it('a customer who said "stop" gets nothing, until they write again', async () => {
    const t = await tenant({ isDemo: true, simulator: true });
    const [org] = await rawDb(db)
      .insert(schema.organizations)
      .values({ tenantId: t.id, name: 'Quiet Co', nameNormalized: 'quiet co', kind: 'customer' })
      .returning({ id: schema.organizations.id });
    await rawDb(db)
      .insert(schema.contacts)
      .values({
        tenantId: t.id,
        organizationId: org!.id,
        name: 'Stopper',
        whatsappPhone: '+971501112233',
        optedOutAt: new Date(clock.now().getTime() - 60_000),
      });
    const id = await approvedWhatsApp(t, 2);
    await execute(job(t, id));
    const a = await approvalsRepo.getApproval(t.scope, id);
    expect(a?.status).toBe('failed');
    expect(a?.executionError).toMatch(/asked not to be messaged/);
  });

  it('an approved unbilled cost is written to the customer billing export once, and its finding resolved', async () => {
    const t = await tenant({ isDemo: true });
    const [org] = await rawDb(db)
      .insert(schema.organizations)
      .values({ tenantId: t.id, name: 'Al Noor Trading LLC', nameNormalized: 'al noor', kind: 'customer' })
      .returning({ id: schema.organizations.id });
    const [ship] = await rawDb(db)
      .insert(schema.shipments)
      .values({
        tenantId: t.id,
        ref: 'EXE-10305',
        mode: 'road',
        direction: 'import',
        stage: 'delivered',
        customerId: org!.id,
      })
      .returning({ id: schema.shipments.id });
    const [inv] = await rawDb(db)
      .insert(schema.supplierInvoices)
      .values({
        tenantId: t.id,
        shipmentId: ship!.id,
        invoiceNumber: 'INV-20931',
        invoiceNumberNormalized: 'INV20931',
        currency: 'AED',
        lines: [],
        status: 'flagged',
        receivedAt: clock.now(),
      })
      .returning({ id: schema.supplierInvoices.id });
    const [customerInvoice] = await rawDb(db)
      .insert(schema.customerInvoices)
      .values({
        tenantId: t.id,
        number: 'KCS-INV-26453',
        customerId: org!.id,
        shipmentId: ship!.id,
        issueDate: '2026-10-21',
        dueDate: '2026-12-05',
        currency: 'AED',
        totalMinor: 295_000,
        balanceMinor: 295_000,
      })
      .returning({ id: schema.customerInvoices.id });
    await rawDb(db).insert(schema.checks).values({
      tenantId: t.id,
      kind: 'unbilled_cost',
      subjectType: 'shipment',
      subjectId: ship!.id,
      field: 'WAITING',
      result: 'warn',
      severity: 'warn',
      message: 'Waiting time at port is a cost on this shipment and was never billed',
    });
    const { id } = await approvalsRepo.createApproval(
      t.scope,
      {
        crewRoleKey: 'cost_controller',
        kind: 'bill_unbilled_cost',
        title: 'Bill AED 600 of waiting time at port to Al Noor Trading',
        payload: {
          shipmentId: ship!.id,
          customerId: org!.id,
          customerInvoiceId: customerInvoice!.id,
          chargeCode: 'WAITING',
          description: 'Waiting time at port',
          amountMinor: 60_000,
          currency: 'AED',
          costIds: [inv!.id],
        },
        amountMinor: 60_000,
        currency: 'AED',
        idempotencyKey: `bill_unbilled_cost:${ship!.id}:WAITING`,
      },
      { rules: DEFAULT_RULES, now: clock.now() },
    );
    const decided = await approvalsRepo.approveApproval(t.scope, {
      id,
      user: t.owner,
      rules: DEFAULT_RULES,
      now: clock.now(),
      timeZone: 'Asia/Dubai',
    });
    expect(decided.ok).toBe(true);
    await execute(job(t, id));
    await rawDb(db).update(schema.approvals).set({ status: 'approved' }).where(eq(schema.approvals.id, id));
    await execute(job(t, id, 1));
    const key = `exports/${t.id}/customer-billing-${clock.now().toISOString().slice(0, 7)}.csv`;
    const text = new TextDecoder().decode((await storage.get(key))!.bytes);
    const rows = text.trim().split('\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain('EXE-10305');
    expect(rows[1]).toContain('KCS-INV-26453');
    expect(rows[1]).toContain('WAITING');
    expect(rows[1]).toContain('600.00');
    const [check] = await rawDb(db).select().from(schema.checks).where(eq(schema.checks.subjectId, ship!.id));
    expect(check).toMatchObject({ status: 'resolved', approvalId: id });
    expect((await approvalsRepo.getApproval(t.scope, id))?.status).toBe('executed');
  });

  it('a payment reminder is re-checked when sent: a paid invoice cancels it, one still owed goes out', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const [org] = await rawDb(db)
      .insert(schema.organizations)
      .values({ tenantId: t.id, name: 'Al Noor Trading LLC', nameNormalized: 'al noor', kind: 'customer' })
      .returning({ id: schema.organizations.id });
    const invoice = async (number: string) => {
      const [row] = await rawDb(db)
        .insert(schema.customerInvoices)
        .values({
          tenantId: t.id,
          number,
          customerId: org!.id,
          issueDate: '2026-09-01',
          dueDate: '2026-10-01',
          currency: 'AED',
          totalMinor: 1_240_000,
          balanceMinor: 1_240_000,
          status: 'overdue',
        })
        .returning({ id: schema.customerInvoices.id });
      return row!.id;
    };
    const reminder = async (invoiceId: string, number: string) => {
      const payload = {
        customerId: org!.id,
        invoiceIds: [invoiceId],
        cadenceStep: 1,
        message: {
          channel: 'email',
          to: [{ email: 'accounts@alnoor.example', name: 'Accounts' }],
          subject: 'Al Noor Trading: overdue invoices',
          body: `${number}, AED 12,400.00, is overdue.`,
        },
      };
      const { id } = await approvalsRepo.createApproval(
        t.scope,
        {
          crewRoleKey: 'credit_controller',
          kind: 'send_payment_reminder',
          title: `Friendly payment reminder to Al Noor Trading: ${number}`,
          payload,
          evidence: { invoices: [{ number, balanceMinor: 1_240_000, currency: 'AED' }] },
          organizationId: org!.id,
          idempotencyKey: newTraceId(),
        },
        { rules: DEFAULT_RULES, now: clock.now() },
      );
      const decided = await approvalsRepo.approveApproval(t.scope, {
        id,
        user: t.owner,
        rules: DEFAULT_RULES,
        now: clock.now(),
        timeZone: 'Asia/Dubai',
      });
      expect(decided.ok).toBe(true);
      return id;
    };
    const paidId = await invoice('KCS-INV-27101');
    const paidReminder = await reminder(paidId, 'KCS-INV-27101');
    // Paid after the reminder was approved, before it left.
    await rawDb(db)
      .update(schema.customerInvoices)
      .set({ balanceMinor: 0, status: 'paid' })
      .where(eq(schema.customerInvoices.id, paidId));
    await execute(job(t, paidReminder));
    const cancelled = await approvalsRepo.getApproval(t.scope, paidReminder);
    expect(cancelled?.status).toBe('cancelled');
    expect(cancelled?.decisionNote).toMatch(/^Paid on \d{1,2} \w{3} — reminder not sent$/);
    expect(await approvalsRepo.sentMessages(t.scope, paidReminder)).toEqual([]);

    // Partly paid since drafting: the amounts in the reminder are wrong, so it is not sent either.
    const partId = await invoice('KCS-INV-27102');
    const partReminder = await reminder(partId, 'KCS-INV-27102');
    await rawDb(db)
      .update(schema.customerInvoices)
      .set({ balanceMinor: 240_000, status: 'partially_paid' })
      .where(eq(schema.customerInvoices.id, partId));
    await execute(job(t, partReminder));
    expect((await approvalsRepo.getApproval(t.scope, partReminder))?.decisionNote).toBe(
      'The balance changed since the reminder was drafted — a new one will be drafted',
    );

    const owedId = await invoice('KCS-INV-27103');
    const owedReminder = await reminder(owedId, 'KCS-INV-27103');
    await execute(job(t, owedReminder));
    expect((await approvalsRepo.getApproval(t.scope, owedReminder))?.status).toBe('executed');
    expect(await approvalsRepo.sentMessages(t.scope, owedReminder)).toHaveLength(1);
    const [row] = await rawDb(db)
      .select({ count: schema.customerInvoices.reminderCount })
      .from(schema.customerInvoices)
      .where(eq(schema.customerInvoices.id, owedId));
    expect(row?.count).toBe(1);
  });

  it('a crash after sending never sends twice when the approval is retried', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const id = await approved(t);
    await execute(job(t, id));
    // Simulate a crash between the send and the "executed" mark: back to approved, as a retry finds it.
    await rawDb(db).update(schema.approvals).set({ status: 'approved' }).where(eq(schema.approvals.id, id));
    await execute(job(t, id, 1));
    expect((await outbound(id)).filter((r) => r.status === 'sent')).toHaveLength(1);
    const messages = await rawDb(db).select().from(schema.messages).where(eq(schema.messages.tenantId, t.id));
    expect(messages).toHaveLength(1);
  });

  it('a demo tenant never uses a real mailbox, even when one is configured (09)', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true, outlookCreds: true });
    const id = await approved(t);
    await execute(job(t, id));
    expect((await outbound(id)).map((r) => r.adapter)).toEqual(['email/demo']);
  });

  it('without a mailbox the approval fails at once, visibly, and the approver is notified', async () => {
    const t = await tenant({ isDemo: false });
    const id = await approved(t);
    await execute(job(t, id));
    expect(await approvalsRepo.getApproval(t.scope, id)).toMatchObject({
      status: 'failed',
      executionError: 'No mailbox is connected (Settings → Connections)',
    });
    expect(notified.find((n) => n.link === `/app/approvals/${id}`)).toMatchObject({
      kind: 'approval_failed',
      recipients: [{ userId: t.owner.id }],
      channels: ['in_app'],
    });
  });

  it('link_message links the email to the chosen shipment', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const [connection] = await rawDb(db)
      .select()
      .from(schema.connections)
      .where(eq(schema.connections.tenantId, t.id));
    const [message] = await rawDb(db)
      .insert(schema.messages)
      .values({
        tenantId: t.id,
        connectionId: connection!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: newTraceId(),
      })
      .returning({ id: schema.messages.id });
    const [shipment] = await rawDb(db)
      .insert(schema.shipments)
      .values({ tenantId: t.id, ref: `EXE-${newTraceId().slice(-5)}`, mode: 'air', direction: 'import' })
      .returning({ id: schema.shipments.id });
    const id = await approved(
      t,
      { messageId: message!.id, candidateShipmentIds: [shipment!.id], chosenShipmentId: shipment!.id },
      'link_message',
    );
    await execute(job(t, id));
    const [linked] = await rawDb(db)
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, message!.id));
    expect(linked).toMatchObject({ shipmentId: shipment!.id, linkMethod: 'manual' });
    expect((await approvalsRepo.getApproval(t.scope, id))!.status).toBe('executed');
  });

  const crewMode = (t: T, mode: 'off' | 'draft_only' | 'normal') =>
    rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode })
      .onConflictDoUpdate({ target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey], set: { mode } });

  it('checks the crew mode at sending time: draft-only copies, off fails (04 §5)', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const copied = await approved(t);
    await crewMode(t, 'draft_only');
    await execute(job(t, copied));
    expect((await approvalsRepo.getApproval(t.scope, copied))!.status).toBe('copied');
    expect(await outbound(copied)).toEqual([]);

    await crewMode(t, 'normal');
    const off = await approved(t);
    await crewMode(t, 'off');
    await execute(job(t, off));
    expect(await approvalsRepo.getApproval(t.scope, off)).toMatchObject({
      status: 'failed',
      executionError: 'This crew member is switched off: nothing was sent',
    });
    expect(await outbound(off)).toEqual([]);
  });

  it('the hourly email rate holds the 61st email and queues it again, without failing it (02 §4.7)', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const [conn] = await rawDb(db)
      .select({ id: schema.connections.id })
      .from(schema.connections)
      .where(eq(schema.connections.tenantId, t.id));
    await rawDb(db)
      .insert(schema.messages)
      .values(
        Array.from({ length: 60 }, (_, i) => ({
          tenantId: t.id,
          connectionId: conn!.id,
          channel: 'email' as const,
          direction: 'outbound' as const,
          externalId: `rate-${i}-${newTraceId()}`,
          sentAt: new Date(),
        })),
      );
    const requeued: Array<{ id: string; after: number }> = [];
    const limited = approvalExecuteJob({
      db,
      env,
      storage,
      notifier,
      clock,
      log,
      retryLimit: 3,
      requeue: async (id, _tenant, after) => {
        requeued.push({ id, after });
      },
    });
    const id = await approved(t);
    await limited(job(t, id));
    expect(await approvalsRepo.getApproval(t.scope, id)).toMatchObject({
      status: 'approved',
      attempts: 0,
      executionError: expect.stringContaining('60 emails went out in the last hour'),
    });
    expect(requeued).toEqual([{ id, after: 300 }]);
    expect(await outbound(id)).toEqual([]);
  });

  it("the operator's kill switch stops every external send (02 §2.2)", async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const id = await approved(t);
    await rawDb(db)
      .update(schema.tenants)
      .set({ settings: { operator: { outboundKillSwitch: true } } })
      .where(eq(schema.tenants.id, t.id));
    await execute(job(t, id));
    expect(await approvalsRepo.getApproval(t.scope, id)).toMatchObject({
      status: 'failed',
      executionError: 'Outbound sending is stopped by the operator: nothing was sent',
    });
    expect(await outbound(id)).toEqual([]);
  });

  it('a real tenant with a broken Outlook connection never falls back to the demo outbox', async () => {
    const t = await tenant({ isDemo: false, demoEmail: true });
    await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId: t.id,
        kind: 'outlook',
        status: 'connected',
        displayName: 'Outlook',
        config: { mailbox: 'ops@client.test' },
        credentialsEncrypted: encryptCredentials(randomBytes(32).toString('base64'), { accessToken: 'x' }),
      });
    const id = await approved(t);
    await execute(job(t, id));
    expect(await approvalsRepo.getApproval(t.scope, id)).toMatchObject({
      status: 'failed',
      executionError: 'Reconnect Outlook (Settings → Connections): its stored sign-in could not be used',
    });
    expect(await outbound(id)).toEqual([]);
  });

  it('records the send on the business clock (APP_NOW pins it, like the decision)', async () => {
    const pinned = '2026-10-27T05:44:00.000Z';
    const pinnedExecute = approvalExecuteJob({
      db,
      env: { ...env, APP_NOW: pinned },
      storage: new FakeStorage(),
      notifier,
      clock,
      log,
      retryLimit: 3,
    });
    const t = await tenant({ isDemo: true, demoEmail: true });
    const id = await approved(t);
    await pinnedExecute(job(t, id));
    const [row] = await outbound(id);
    expect(row!.sentAt!.toISOString()).toBe(pinned);
    expect((await approvalsRepo.getApproval(t.scope, id))!.executedAt!.toISOString()).toBe(pinned);
  });

  it('recovery re-queues an approval left without a job and fails an interrupted send', async () => {
    const t = await tenant({ isDemo: true, demoEmail: true });
    const waiting = await approved(t);
    const interrupted = await approved(t);
    await approvalsRepo.claimForExecution(t.scope, interrupted, clock.now());
    // Older than anything else in the shared test database, so the oldest-first recovery takes it.
    const old = new Date('2000-01-01T00:00:00Z');
    await rawDb(db)
      .update(schema.approvals)
      .set({ updatedAt: old })
      .where(and(eq(schema.approvals.tenantId, t.id)));
    const requeued: string[] = [];
    await approvalsRecoverJob({
      db,
      system: () => asSystem(db),
      clock,
      log,
      notifier,
      requeue: async (a) => void requeued.push(a.id),
    })();
    expect(requeued).toContain(waiting);
    expect(requeued).not.toContain(interrupted);
    expect(await approvalsRepo.getApproval(t.scope, interrupted)).toMatchObject({
      status: 'failed',
      executionError: expect.stringContaining('Check the outbox before retrying'),
    });
    expect(notified.find((n) => n.link === `/app/approvals/${interrupted}`)).toMatchObject({
      kind: 'approval_failed',
      recipients: [{ userId: t.owner.id }],
    });
  });
});
