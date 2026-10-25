import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, connect, forTenant, supplierInvoicesRepo, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { Notifier } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalExecuteJob } from './jobs/approval-execute';

// Posting supplier invoices through the executor (02 §3.4 step 5, 10-testing AP): only after approval,
// through the tenant's accounting system, once, with the corrected total only when code computed it.

const url = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';
const db: Db = connect(url, { max: 3 });
afterAll(() => db.close());
const log = createLogger({
  service: 'test',
  env: 'test',
  level: 'error',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});
const clock = fixedClock(new Date('2026-10-27T12:00:00Z'));
const notifier: Notifier = { notify: async () => ({ emailed: [], notified: [] }) };
const storage = new FakeStorage();
const env = {
  APP_ENV: 'test' as const,
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  EMAIL_DEMO_FORWARD: false,
  SMTP_HOST: undefined,
  SMTP_PORT: 1025,
  SMTP_USER: undefined,
  SMTP_PASSWORD: undefined,
  MAIL_FROM: undefined,
};
const execute = approvalExecuteJob({ db, env, storage, notifier, clock, log, retryLimit: 3 });

async function tenant(isDemo: boolean, zoho = false) {
  const suffix = newTraceId().slice(-8).toLowerCase();
  const [t] = await rawDb(db)
    .insert(schema.tenants)
    .values({ name: `Post ${suffix}`, slug: `post-${suffix}`, refPrefix: 'PST', isDemo })
    .returning({ id: schema.tenants.id });
  const [owner] = await rawDb(db)
    .insert(schema.users)
    .values({ tenantId: t!.id, email: `owner-${suffix}@post.test`, name: 'Owner', role: 'owner' })
    .returning({ id: schema.users.id });
  if (zoho) {
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t!.id, kind: 'zoho_books', status: 'connected', displayName: 'Zoho Books' });
  }
  const scope = forTenant(db, systemContext(t!.id, newTraceId()));
  const [supplier] = await rawDb(db)
    .insert(schema.organizations)
    .values({
      tenantId: t!.id,
      name: 'Gulf Line Haulage',
      nameNormalized: 'gulf line haulage',
      kind: 'supplier',
      country: 'AE',
    })
    .returning({ id: schema.organizations.id });
  return {
    id: t!.id,
    scope,
    supplierId: supplier!.id,
    owner: { id: owner!.id, name: 'Owner', role: 'owner' as const, approvalLimitMinor: null },
  };
}
type T = Awaited<ReturnType<typeof tenant>>;

/** INV-20931 as read: lines 3,170.00 + VAT 158.50, printed total 5,478.50, flagged by the arithmetic check. */
async function inv20931(t: T) {
  const [file] = await rawDb(db)
    .insert(schema.files)
    .values({
      tenantId: t.id,
      storageKey: `test/${t.id}/${newTraceId()}.pdf`,
      filename: 'INV-20931.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4,
      sha256: newTraceId(),
      source: 'upload',
    })
    .returning({ id: schema.files.id });
  const { id } = await supplierInvoicesRepo.createFromFile(t.scope, {
    fileId: file!.id,
    documentId: null,
    supplierId: t.supplierId,
    shipmentId: null,
    quoteId: null,
    invoiceNumber: 'INV-20931',
    invoiceNumberNormalized: '20931',
    invoiceDate: '2026-10-26',
    dueDate: '2026-11-26',
    currency: 'AED',
    subtotalMinor: 317_000,
    vatMinor: 15_850,
    totalMinor: 547_850,
    lines: [
      {
        description: 'Haulage Jebel Ali → Al Quoz',
        qty: 2,
        unitPriceMinor: 120_000,
        amountMinor: 240_000,
        vatRate: 5,
        vatMinor: 12_000,
        chargeCode: 'TRANSPORT_LOCAL',
        shipmentRef: null,
      },
      {
        description: 'Waiting time at port',
        qty: 4,
        unitPriceMinor: 15_000,
        amountMinor: 60_000,
        vatRate: 5,
        vatMinor: 3_000,
        chargeCode: 'WAITING',
        shipmentRef: null,
      },
      {
        description: 'Port gate pass',
        qty: 2,
        unitPriceMinor: 8_500,
        amountMinor: 17_000,
        vatRate: 5,
        vatMinor: 850,
        chargeCode: 'PORT_FEES',
        shipmentRef: null,
      },
    ],
    supplierTrn: '100234567800003',
    documentKind: 'invoice',
    extracted: null,
    aiCallId: null,
    receivedAt: clock.now(),
  });
  await supplierInvoicesRepo.saveChecks(t.scope, {
    invoiceId: id,
    checks: [
      {
        kind: 'invoice_arithmetic',
        result: 'fail',
        severity: 'crit',
        message: 'x',
        details: { correctTotalMinor: 332_850 },
      },
    ],
    status: 'flagged',
    now: clock.now(),
  });
  return id;
}

async function approve(
  t: T,
  payload: Record<string, unknown>,
  kind: 'post_supplier_invoice' | 'resolve_mismatch' = 'post_supplier_invoice',
) {
  const { id } = await approvalsRepo.createApproval(
    t.scope,
    {
      crewRoleKey: 'accounts_payable_officer',
      kind,
      title: "Total doesn't match lines",
      payload,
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
    // The invoice's failed check is confirmed, as a person does with "Approve anyway".
    checksConfirmed: true,
  });
  if (!decided.ok) throw new Error(`${decided.code}: ${decided.message}`);
  return id;
}

const job = (t: T, approvalId: string, retryCount = 0) =>
  ({
    id: newTraceId(),
    name: 'approval.execute',
    data: { approvalId, tenantId: t.id, traceId: newTraceId() },
    retryCount,
  }) as unknown as Job<unknown>;

describe('posting supplier invoices', () => {
  it('a demo tenant posts to the simulated Zoho Books, once', async () => {
    const t = await tenant(true);
    const invoiceId = await inv20931(t);
    const approvalId = await approve(t, { invoiceIds: [invoiceId] });
    await execute(job(t, approvalId));
    const invoice = await supplierInvoicesRepo.getInvoice(t.scope, invoiceId);
    expect(invoice).toMatchObject({ status: 'posted' });
    expect(invoice?.postingRef).toMatch(/^BL-DEMO-/);
    expect((await approvalsRepo.getApproval(t.scope, approvalId))?.status).toBe('executed');
    const audit = await rawDb(db)
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.subjectId, invoiceId));
    expect(audit.filter((a) => a.action === 'invoice.posted')).toHaveLength(1);
  });

  it('without an accounting connection the bill goes to the monthly export, with the corrected total and its note', async () => {
    const t = await tenant(false);
    const invoiceId = await inv20931(t);
    const approvalId = await approve(t, {
      invoiceIds: [invoiceId],
      corrections: [{ invoiceId, totalMinor: 332_850, note: 'Total did not match lines' }],
    });
    await execute(job(t, approvalId));
    const csv = new TextDecoder().decode(
      (await storage.get(`exports/${t.id}/supplier-bills-2026-10.csv`))!.bytes,
    );
    expect(csv).toContain('INV-20931,Gulf Line Haulage');
    expect(csv).toContain('3328.50');
    expect(csv).toContain('Corrected from AED 5,478.50 to AED 3,328.50: Total did not match lines');
    expect((await supplierInvoicesRepo.getInvoice(t.scope, invoiceId))?.status).toBe('posted');
  });

  it('a corrected total other than the computed one is refused', async () => {
    const t = await tenant(true);
    const invoiceId = await inv20931(t);
    const approvalId = await approve(t, {
      invoiceIds: [invoiceId],
      corrections: [{ invoiceId, totalMinor: 300_000, note: 'Lower please' }],
    });
    await execute(job(t, approvalId));
    const approval = await approvalsRepo.getApproval(t.scope, approvalId);
    expect(approval).toMatchObject({
      status: 'failed',
      executionError: 'The corrected total must be the total of the lines and VAT',
    });
    expect((await supplierInvoicesRepo.getInvoice(t.scope, invoiceId))?.status).toBe('flagged');
  });

  it('a Zoho connection that cannot be used fails readably, with nothing posted', async () => {
    const t = await tenant(false, true);
    const invoiceId = await inv20931(t);
    const approvalId = await approve(t, { invoiceIds: [invoiceId] });
    await execute(job(t, approvalId));
    expect((await approvalsRepo.getApproval(t.scope, approvalId))?.executionError).toContain(
      'Reconnect Zoho Books',
    );
    expect((await supplierInvoicesRepo.getInvoice(t.scope, invoiceId))?.status).toBe('flagged');
  });

  it('a mismatch accepted as it is executes without sending anything', async () => {
    const t = await tenant(true);
    const approvalId = await approve(
      t,
      { documentId: null, checkIds: [crypto.randomUUID()], resolution: 'accept_as_is', message: null },
      'resolve_mismatch',
    );
    await execute(job(t, approvalId));
    expect((await approvalsRepo.getApproval(t.scope, approvalId))?.status).toBe('executed');
  });
});
