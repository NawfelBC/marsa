import { DirectoryFixtureStore, ProviderSet, promptRegistry, SpendCache, type AiRuntime } from '@marsa/ai';
import { DEFAULT_RULES, type Rules } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, creditRepo, forTenant, systemContext, type TenantDb } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb, type TestTenant } from '@marsa/db/testing';
import type { FileStorage, Notifier, StoredObject } from '@marsa/integrations';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readPaymentReply } from './replies';
import { remindCustomer, scanOverdue, type CreditDeps } from './reminders';

// The Credit Controller (02 §3.11, its acceptance): the cadence drafts friendly → firm → final reminders
// for approval with the statement attached, one at a time, then hands the account to finance; disputed
// invoices, excluded customers and promised payments get none; a reply disputing an invoice or promising
// a day is acted on. Recorded Gemini answers; set MARSA_RECORD=1 (with GEMINI_API_KEY) to record.

const RECORD = process.env.MARSA_RECORD === '1';
if (RECORD) vi.setConfig({ testTimeout: 300_000 });
const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;
const db = testDb();
afterAll(() => db.close());
const now = new Date('2026-10-27T06:00:00Z'); // Tuesday 10:00 Dubai
const DAY = 86_400_000;
const notified: Array<{ title: string; body: string | null }> = [];
const notifier: Notifier = {
  notify: async (m) => {
    notified.push({ title: m.title, body: m.body ?? null });
    return { emailed: [], notified: [] };
  },
};

class MemoryStorage implements FileStorage {
  readonly id = 'storage/memory';
  readonly objects = new Map<string, StoredObject>();
  async put(key: string, bytes: Uint8Array, contentType: string) {
    this.objects.set(key, { bytes, contentType });
  }
  async get(key: string) {
    return this.objects.get(key) ?? null;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: RECORD ? 'fake' : 'gemini',
      GEMINI_API_KEY: RECORD ? process.env.GEMINI_API_KEY : 'unused-offline',
      AI_MODEL_FAST: process.env.AI_MODEL_FAST,
      AI_MODEL_SMART: process.env.AI_MODEL_SMART,
      AI_OFFLINE_MODE: !RECORD,
      AI_FAKE_MODE: RECORD ? 'record' : 'replay',
      GEMINI_INLINE_MAX_BYTES: 20_000_000,
    },
    { fixtureStore: new DirectoryFixtureStore(`${FIXTURES}recordings`) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => now,
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

let t: TestTenant;
let scope: TenantDb;
let rules: Rules;
let connectionId: string;
const storage = new MemoryStorage();
const deps = (at = now): CreditDeps => ({
  scope,
  ai: runtime,
  notifier,
  storage,
  accounting: null,
  rules,
  now: at,
  timeZone: 'Asia/Dubai',
});

const day = (offset: number) => new Date(now.getTime() + offset * DAY).toISOString().slice(0, 10);

async function customer(
  name: string,
  over: Partial<typeof schema.organizations.$inferInsert> = {},
  contact: { name: string; email: string } | null = {
    name: 'Accounts',
    email: `accounts@${name.toLowerCase().replace(/[^a-z]/g, '')}.example`,
  },
) {
  const [org] = await rawDb(db)
    .insert(schema.organizations)
    .values({
      tenantId: t.id,
      name,
      nameNormalized: name.toLowerCase(),
      kind: 'customer',
      roles: ['customer'],
      ...over,
    })
    .returning({ id: schema.organizations.id });
  if (contact)
    await rawDb(db)
      .insert(schema.contacts)
      .values({ tenantId: t.id, organizationId: org!.id, ...contact, isPrimary: true });
  return org!.id;
}

async function invoice(
  customerId: string,
  number: string,
  dueOffset: number,
  balanceMinor: number,
  over: Partial<typeof schema.customerInvoices.$inferInsert> = {},
) {
  const [row] = await rawDb(db)
    .insert(schema.customerInvoices)
    .values({
      tenantId: t.id,
      number,
      customerId,
      issueDate: day(dueOffset - 30),
      dueDate: day(dueOffset),
      currency: 'AED',
      totalMinor: balanceMinor,
      balanceMinor,
      status: 'overdue',
      ...over,
    })
    .returning({ id: schema.customerInvoices.id });
  return row!.id;
}

async function email(customerId: string, subject: string, body: string) {
  const [row] = await rawDb(db)
    .insert(schema.messages)
    .values({
      tenantId: t.id,
      connectionId,
      channel: 'email',
      direction: 'inbound',
      externalId: newTraceId(),
      fromAddress: 'accounts@customer.example',
      organizationId: customerId,
      subject,
      bodyText: body,
      classification: 'payment',
      status: 'processed',
    })
    .returning({ id: schema.messages.id });
  return row!.id;
}

/** A reminder given earlier, as the approvals queue keeps it. */
async function earlierReminder(customerId: string, invoiceIds: string[], step: 1 | 2 | 3, daysAgo: number) {
  await rawDb(db)
    .insert(schema.approvals)
    .values({
      tenantId: t.id,
      crewRoleKey: 'credit_controller',
      kind: 'send_payment_reminder',
      title: 'Earlier reminder',
      status: 'executed',
      payload: { customerId, invoiceIds, cadenceStep: step },
      originalPayload: {},
      organizationId: customerId,
      requiredRole: 'staff',
      idempotencyKey: `earlier:${newTraceId()}`,
      traceId: newTraceId(),
      createdAt: new Date(now.getTime() - daysAgo * DAY),
    });
}

beforeAll(async () => {
  t = await createTestTenant(db, { name: 'Khaleej Cargo Services' });
  scope = forTenant(db, systemContext(t.id, newTraceId(), 'credit_controller'));
  const finance = await createTestUser(db, t.id, {
    role: 'staff',
    department: 'finance',
    name: 'Reema Haddad',
  });
  rules = { ...DEFAULT_RULES, escalation: { financeUserId: finance.id } };
  const [conn] = await rawDb(db)
    .insert(schema.connections)
    .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
    .returning({ id: schema.connections.id });
  connectionId = conn!.id;
  await rawDb(db)
    .insert(schema.mailboxes)
    .values({ tenantId: t.id, connectionId, address: 'accounts@khaleej.example', purpose: 'accounts' });
});

describe('the Credit Controller (02 §3.11)', () => {
  let alNoor: string;
  let noorInvoices: string[];

  it('drafts a friendly reminder for what is overdue, with the statement, once', async () => {
    alNoor = await customer('Al Noor Trading LLC');
    noorInvoices = [
      await invoice(alNoor, 'KCS-INV-27101', -8, 1_240_000),
      // Partly paid: the reminder asks for the balance.
      await invoice(alNoor, 'KCS-INV-27118', -5, 315_000, { totalMinor: 615_000, status: 'partially_paid' }),
    ];
    // Not due yet: not in the reminder.
    await invoice(alNoor, 'KCS-INV-27140', 4, 880_000, { status: 'open' });

    const outcome = await remindCustomer(
      deps(),
      (await creditRepo.customersOwing(scope)).find((c) => c.id === alNoor)!,
    );
    expect(outcome).toMatchObject({ kind: 'drafted', step: 'friendly' });
    if (outcome.kind !== 'drafted') return;
    const approval = await approvalsRepo.getApproval(scope, outcome.approvalId);
    expect(approval).toMatchObject({
      kind: 'send_payment_reminder',
      status: 'pending',
      title: 'Friendly payment reminder to Al Noor Trading: AED 15,550.00 overdue',
    });
    const payload = approval!.payload as {
      invoiceIds: string[];
      cadenceStep: number;
      message: { channel: string; subject: string; body: string; attachments: Array<{ fileId: string }> };
    };
    expect(payload.cadenceStep).toBe(1);
    expect(payload.invoiceIds.sort()).toEqual([...noorInvoices].sort());
    expect(payload.message.channel).toBe('email');
    expect(payload.message.body).toContain('KCS-INV-27101');
    expect(payload.message.body).toContain('KCS-INV-27118');
    expect(payload.message.body).not.toContain('KCS-INV-27140');
    // The statement: a PDF stored and attached.
    expect(payload.message.attachments).toHaveLength(1);
    const [file] = await rawDb(db)
      .select()
      .from(schema.files)
      .where(eq(schema.files.id, payload.message.attachments[0]!.fileId));
    expect(file).toMatchObject({ source: 'generated', mimeType: 'application/pdf' });
    const pdf = await storage.get(file!.storageKey);
    expect(new TextDecoder().decode(pdf!.bytes.slice(0, 5))).toBe('%PDF-');

    // The next scan: the reminder is waiting for approval, so nothing new.
    const again = await remindCustomer(
      deps(),
      (await creditRepo.customersOwing(scope)).find((c) => c.id === alNoor)!,
    );
    expect(again).toEqual({ kind: 'skipped', reason: 'waiting_for_approval' });
  });

  it('disputed invoices, excluded customers and promised payments get no reminder', async () => {
    const disputed = await customer('Gulf Star Foods');
    await invoice(disputed, 'KCS-INV-27201', -15, 400_000, { status: 'disputed' });
    const key = await customer('Emirates Steel Works', { flags: { noAutoReminders: true } });
    await invoice(key, 'KCS-INV-27202', -25, 2_000_000);
    const promised = await customer('Pearl Home Furnishings', { flags: { paymentPromisedUntil: day(3) } });
    await invoice(promised, 'KCS-INV-27203', -9, 300_000);
    const owing = await creditRepo.customersOwing(scope);
    expect(
      await remindCustomer(
        deps(),
        owing.find((c) => c.id === disputed)!,
      ),
    ).toEqual({
      kind: 'skipped',
      reason: 'nothing_overdue',
    });
    expect(
      await remindCustomer(
        deps(),
        owing.find((c) => c.id === key)!,
      ),
    ).toEqual({
      kind: 'skipped',
      reason: 'excluded',
    });
    expect(
      await remindCustomer(
        deps(),
        owing.find((c) => c.id === promised)!,
      ),
    ).toEqual({
      kind: 'skipped',
      reason: 'promised',
    });
  });

  it('waits 5 working days between reminders, then hands the account over after the final one', async () => {
    const soon = await customer('Crescent Auto Parts');
    const soonInvoice = await invoice(soon, 'KCS-INV-27301', -12, 500_000);
    await earlierReminder(soon, [soonInvoice], 1, 2);
    const final = await customer('Dune Pharma Distribution', { creditLimitMinor: 1_000_000 });
    const finalInvoice = await invoice(final, 'KCS-INV-27302', -40, 1_500_000);
    await earlierReminder(final, [finalInvoice], 3, 8);
    const owing = await creditRepo.customersOwing(scope);
    expect(
      await remindCustomer(
        deps(),
        owing.find((c) => c.id === soon)!,
      ),
    ).toEqual({
      kind: 'skipped',
      reason: 'too_soon',
    });
    expect(
      await remindCustomer(
        deps(),
        owing.find((c) => c.id === final)!,
      ),
    ).toEqual({ kind: 'escalated' });
    const told = notified.find((n) => n.title.startsWith('Dune Pharma Distribution has not paid'));
    expect(told?.body).toContain('over its credit limit');
    // Handed over: no more drafts.
    const after = (await creditRepo.customersOwing(scope)).find((c) => c.id === final)!;
    expect(after.escalatedAt).not.toBeNull();
    expect(await remindCustomer(deps(), after)).toEqual({ kind: 'skipped', reason: 'escalated' });
  });

  it('the daily scan lists excluded customers and those nobody can be written to', async () => {
    const nobody = await customer('Silent Traders', {}, null);
    await invoice(nobody, 'KCS-INV-27401', -6, 200_000);
    const result = await scanOverdue(deps());
    expect(result.excluded).toContain('Emirates Steel Works');
    expect(result.noContact).toContain('Silent Traders');
  });

  it('a reply disputing an invoice marks it disputed and withdraws the waiting reminder', async () => {
    const id = await email(
      alNoor,
      'RE: Al Noor Trading - overdue invoices',
      'Regarding KCS-INV-27118, we never agreed to the storage charges on this invoice. Please issue a credit note. KCS-INV-27101 will be paid this week.',
    );
    expect(await readPaymentReply(deps(), id)).toEqual({ kind: 'disputed', invoices: ['KCS-INV-27118'] });
    const [row] = await rawDb(db)
      .select({ status: schema.customerInvoices.status })
      .from(schema.customerInvoices)
      .where(eq(schema.customerInvoices.id, noorInvoices[1]!));
    expect(row?.status).toBe('disputed');
    const pending = await rawDb(db)
      .select()
      .from(schema.approvals)
      .where(
        and(
          eq(schema.approvals.organizationId, alNoor),
          eq(schema.approvals.kind, 'send_payment_reminder'),
          eq(schema.approvals.status, 'pending'),
        ),
      );
    expect(pending).toEqual([]);
    expect(
      notified.some((n) => n.title === 'Al Noor Trading disputes KCS-INV-27118: no more reminders for it'),
    ).toBe(true);
  });

  it('a promised day snoozes reminders until then', async () => {
    const oasis = await customer('Oasis Medical Supplies');
    await invoice(oasis, 'KCS-INV-27501', -8, 640_000);
    const id = await email(oasis, 'RE: overdue invoice', 'Payment will be made on 5 November.');
    expect(await readPaymentReply(deps(), id)).toEqual({ kind: 'promised', until: '2026-11-05' });
    const owing = (await creditRepo.customersOwing(scope)).find((c) => c.id === oasis)!;
    expect(owing.promisedUntil).toBe('2026-11-05');
    expect(await remindCustomer(deps(), owing)).toEqual({ kind: 'skipped', reason: 'promised' });
  });
});
