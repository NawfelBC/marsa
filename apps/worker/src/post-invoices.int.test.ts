import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { fixedClock } from '@marsa/core/clock';
import { ok } from '@marsa/core/result';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import type { AiRuntime } from '@marsa/ai';
import { prepareBatch, processInvoiceFile } from '@marsa/crew';
import { approvalsRepo, connect, forTenant, supplierInvoicesRepo, systemContext, type Db } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import type { AccountingAdapter, Notifier, SupplierBill } from '@marsa/integrations';
import { FakeStorage } from '@marsa/integrations/adapters';
import { createLogger } from '@marsa/observability';
import { eq } from 'drizzle-orm';
import type { Job } from 'pg-boss';
import { afterAll, describe, expect, it } from 'vitest';
import { approvalExecuteJob } from './jobs/approval-execute';
import { postInvoices } from './jobs/post-invoices';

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
      executionError: 'INV-20931: The corrected total must be the total of the lines and VAT',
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

// The review fixes (M7): what is posted is what was decided, each invoice on its own.
class CapturingAdapter implements AccountingAdapter {
  readonly adapter = 'accounting/test';
  readonly label = 'Test books';
  readonly bills: SupplierBill[] = [];
  async findBill() {
    return ok(null);
  }
  async postSupplierBill(bill: SupplierBill) {
    this.bills.push(bill);
    return ok({ postingRef: `ref-${this.bills.length}`, postedTotalMinor: bill.totalMinor });
  }
  async invoiceBalances() {
    return ok(null);
  }
}

async function plainInvoice(
  t: T,
  over: {
    number?: string | null;
    lines?: Array<[string, number | null, number | null, number, string]>;
    status?: 'ready_to_post' | 'flagged';
  } = {},
) {
  const [file] = await rawDb(db)
    .insert(schema.files)
    .values({
      tenantId: t.id,
      storageKey: `test/${t.id}/${newTraceId()}.pdf`,
      filename: 'x.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4,
      sha256: newTraceId(),
      source: 'upload',
    })
    .returning({ id: schema.files.id });
  const lines = (over.lines ?? [['Haulage', 1, 100_000, 100_000, 'TRANSPORT_LOCAL']]).map(
    ([description, qty, unitPriceMinor, amountMinor, chargeCode]) => ({
      description,
      qty,
      unitPriceMinor,
      amountMinor,
      vatRate: 5,
      vatMinor: Math.round(amountMinor * 0.05),
      chargeCode,
      shipmentRef: null,
    }),
  );
  const subtotal = lines.reduce((s, l) => s + l.amountMinor, 0);
  const vat = lines.reduce((s, l) => s + l.vatMinor, 0);
  const number = over.number === undefined ? `DH-${newTraceId().slice(-5)}` : over.number;
  const { id } = await supplierInvoicesRepo.createFromFile(t.scope, {
    fileId: file!.id,
    documentId: null,
    supplierId: t.supplierId,
    shipmentId: null,
    quoteId: null,
    invoiceNumber: number,
    invoiceNumberNormalized: number ?? '',
    invoiceDate: '2026-10-26',
    dueDate: null,
    currency: 'AED',
    subtotalMinor: subtotal,
    vatMinor: vat,
    totalMinor: subtotal + vat,
    lines,
    supplierTrn: '100234567800003',
    documentKind: 'invoice',
    extracted: null,
    aiCallId: null,
    receivedAt: clock.now(),
  });
  await supplierInvoicesRepo.saveChecks(t.scope, {
    invoiceId: id,
    checks: [],
    status: over.status ?? 'ready_to_post',
    now: clock.now(),
  });
  return id;
}

const post = (
  t: T,
  adapter: AccountingAdapter,
  payload: {
    invoiceIds: string[];
    corrections?: Array<{ invoiceId: string; totalMinor: number; note: string }>;
  },
  requireMappings = false,
) =>
  postInvoices({
    scope: t.scope,
    storage,
    adapter,
    approvalId: crypto.randomUUID(),
    payload: { invoiceIds: payload.invoiceIds, corrections: payload.corrections ?? [] },
    requireMappings,
    chargeCodes: DEFAULT_RULES.invoices.chargeCodes,
    now: async () => clock.now(),
  });

describe('what is posted is what was decided', () => {
  it('approved as it is: the bill is for the printed total, with a difference line', async () => {
    const t = await tenant(true);
    const id = await inv20931(t);
    const books = new CapturingAdapter();
    await post(t, books, { invoiceIds: [id] });
    const bill = books.bills[0]!;
    expect(bill.totalMinor).toBe(547_850);
    expect(bill.lines.reduce((s, l) => s + l.amountMinor + l.vatMinor, 0)).toBe(547_850);
    expect(bill.lines.at(-1)).toMatchObject({
      description: 'Difference to the invoice total (AED 5,478.50)',
      amountMinor: 215_000,
      vatMinor: 0,
    });
    expect(bill.reference).toMatch(/^marsa-[0-9a-f]{24}$/);
  });

  it('corrected: the computed total, a line charged twice left out', async () => {
    const t = await tenant(true);
    const id = await plainInvoice(t, {
      status: 'flagged',
      lines: [
        ['Delivery order fee', 1, 45_000, 45_000, 'DO'],
        ['Delivery order extension', 1, 97_000, 97_000, 'DO'],
        ['Delivery order extension', 1, 97_000, 97_000, 'DO'],
      ],
    });
    await supplierInvoicesRepo.saveChecks(t.scope, {
      invoiceId: id,
      checks: [
        {
          kind: 'invoice_arithmetic',
          result: 'fail',
          severity: 'crit',
          message: 'Delivery order extension charged twice (AED 970.00)',
          details: { correctTotalMinor: 149_100, duplicateLine: 'Delivery order extension' },
        },
      ],
      status: 'flagged',
      now: clock.now(),
    });
    const books = new CapturingAdapter();
    await post(t, books, {
      invoiceIds: [id],
      corrections: [{ invoiceId: id, totalMinor: 149_100, note: 'Charged twice' }],
    });
    const bill = books.bills[0]!;
    expect(bill.lines.map((l) => l.description)).toEqual(['Delivery order fee', 'Delivery order extension']);
    expect(bill.totalMinor).toBe(149_100);
    expect(bill.lines.reduce((s, l) => s + l.amountMinor + l.vatMinor, 0)).toBe(149_100);
  });

  it('a lump-sum line posts as 1 × its amount', async () => {
    const t = await tenant(true);
    const id = await plainInvoice(t, { lines: [['Customs duty', null, null, 150_000, 'CUSTOMS_DECL_FEE']] });
    const books = new CapturingAdapter();
    await post(t, books, { invoiceIds: [id] });
    expect(books.bills[0]!.lines[0]).toMatchObject({ quantity: 1, rateMinor: 150_000, amountMinor: 150_000 });
  });

  it('Zoho: a standard-rated line with VAT needs its tax code mapped', async () => {
    const t = await tenant(false);
    await supplierInvoicesRepo.saveAccountMapping(t.scope, {
      chargeCode: 'TRANSPORT_LOCAL',
      accountCode: '5100',
      taxCode: null,
    });
    const id = await plainInvoice(t);
    await expect(post(t, new CapturingAdapter(), { invoiceIds: [id] }, true)).rejects.toThrow(
      'map TRANSPORT_LOCAL (tax code) in Settings › Invoices before posting',
    );
  });

  it('one invoice that cannot be posted does not hold back the others', async () => {
    const t = await tenant(true);
    const good = await plainInvoice(t);
    const bad = await plainInvoice(t, { number: null });
    const books = new CapturingAdapter();
    await expect(post(t, books, { invoiceIds: [good, bad] })).rejects.toThrow(
      '1 of 2 posted. An invoice has no number: ask the supplier for one',
    );
    expect((await supplierInvoicesRepo.getInvoice(t.scope, good))?.status).toBe('posted');
    expect(books.bills).toHaveLength(1);
  });

  it('a rejected batch puts its invoices back to "ready to post"', async () => {
    const t = await tenant(true);
    const a = await plainInvoice(t);
    const b = await plainInvoice(t);
    await supplierInvoicesRepo.setStatus(t.scope, [a, b], 'pending_approval', clock.now());
    const { id } = await approvalsRepo.createApproval(
      t.scope,
      {
        crewRoleKey: 'accounts_payable_officer',
        kind: 'post_supplier_invoice',
        title: 'All checks passed · ready to post 2 invoices',
        payload: { invoiceIds: [a, b] },
        evidence: { batch: true },
        idempotencyKey: newTraceId(),
      },
      { rules: DEFAULT_RULES, now: clock.now() },
    );
    const r = await approvalsRepo.rejectApproval(t.scope, {
      id,
      user: t.owner,
      reason: 'not_needed',
      note: null,
      rules: DEFAULT_RULES,
      now: clock.now(),
      timeZone: 'Asia/Dubai',
    });
    expect(r.ok).toBe(true);
    for (const i of [a, b])
      expect((await supplierInvoicesRepo.getInvoice(t.scope, i))?.status).toBe('ready_to_post');
  });
});

describe('the clean-invoice policy (02 §2.5.3)', () => {
  const policyRules = {
    ...DEFAULT_RULES,
    approvals: {
      ...DEFAULT_RULES.approvals,
      policies: {
        ...DEFAULT_RULES.approvals.policies,
        allowPolicyApprovals: true,
        autoPostCleanInvoices: true,
      },
    },
  };
  async function batch(t: T) {
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'accounts_payable_officer', enabled: true, mode: 'normal' })
      .onConflictDoNothing();
    const executed: string[] = [];
    const prepared = await prepareBatch(
      {
        scope: t.scope,
        ai: {} as AiRuntime,
        notifier,
        storage,
        rules: policyRules,
        now: clock.now(),
        execute: async (id) => void executed.push(id),
      },
      { timeZone: 'Asia/Dubai' },
    );
    return { prepared: prepared!, executed };
  }

  it('a clean batch within the staff limit posts without a person', async () => {
    const t = await tenant(true);
    const a = await plainInvoice(t);
    const b = await plainInvoice(t);
    const { prepared, executed } = await batch(t);
    expect(executed).toEqual([prepared.approvalId]);
    expect(await approvalsRepo.getApproval(t.scope, prepared.approvalId)).toMatchObject({
      status: 'approved',
      decidedBy: null,
      decisionNote: 'policy:autoPostCleanInvoices',
    });
    await execute(job(t, prepared.approvalId));
    for (const i of [a, b])
      expect((await supplierInvoicesRepo.getInvoice(t.scope, i))?.status).toBe('posted');
  });

  it('a batch above the staff limit still waits for a person', async () => {
    const t = await tenant(true);
    await plainInvoice(t, { lines: [['Ocean freight', 1, 2_500_000, 2_500_000, 'FREIGHT_SEA']] });
    const { prepared, executed } = await batch(t);
    expect(executed).toEqual([]);
    expect((await approvalsRepo.getApproval(t.scope, prepared.approvalId))?.status).toBe('pending');
  });
});

describe('flagged invoices that lost their way (review M3, M5)', () => {
  it('a corrected copy closes the flagged original as replaced', async () => {
    const t = await tenant(true);
    const original = await plainInvoice(t, { number: 'GL-7001', status: 'flagged' });
    await supplierInvoicesRepo.saveChecks(t.scope, {
      invoiceId: original,
      checks: [{ kind: 'invoice_arithmetic', result: 'fail', severity: 'crit', message: 'x', details: {} }],
      status: 'flagged',
      now: clock.now(),
    });
    const copy = await plainInvoice(t, { number: 'GL-7001' });
    const replaced = await supplierInvoicesRepo.supersedeFlagged(t.scope, {
      supplierId: t.supplierId,
      invoiceNumberNormalized: 'GL-7001',
      keepId: copy,
      fileSha256: 'a-different-file',
      now: clock.now(),
    });
    expect(replaced).toEqual([original]);
    expect(await supplierInvoicesRepo.getInvoice(t.scope, original)).toMatchObject({
      status: 'rejected',
      rejectedReason: 'Replaced by a corrected copy from the supplier',
    });
    expect((await supplierInvoicesRepo.checksOf(t.scope, original))[0]).toMatchObject({
      status: 'resolved',
      resolution: 'corrected_document',
    });
  });

  it('a flagged invoice left without an approval (a crash) gets one on the retry, once', async () => {
    const t = await tenant(true);
    const id = await plainInvoice(t, { status: 'flagged' });
    await supplierInvoicesRepo.saveChecks(t.scope, {
      invoiceId: id,
      checks: [
        {
          kind: 'invoice_trn',
          result: 'fail',
          severity: 'crit',
          message: 'Tax invoice without the supplier TRN',
          details: {},
        },
      ],
      status: 'flagged',
      now: clock.now(),
    });
    const invoice = await supplierInvoicesRepo.getInvoice(t.scope, id);
    const deps = {
      scope: t.scope,
      ai: {} as AiRuntime,
      notifier,
      storage,
      rules: DEFAULT_RULES,
      now: clock.now(),
    };
    expect(await processInvoiceFile(deps, { fileId: invoice!.fileId! })).toEqual({
      kind: 'skipped',
      reason: 'done',
    });
    const pending = await supplierInvoicesRepo.pendingPostingApproval(t.scope, id);
    expect(pending?.title).toBe('VAT check: tax number missing');
    await processInvoiceFile(deps, { fileId: invoice!.fileId! });
    const all = await rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.subjectId, id));
    expect(all).toHaveLength(1);
  });
});
