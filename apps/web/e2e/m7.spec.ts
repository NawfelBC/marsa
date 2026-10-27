import AxeBuilder from '@axe-core/playwright';
import { checkInvoice, invoiceStatus, type InvoiceInput } from '@marsa/core/invoices';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, supplierInvoicesRepo, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M7: Supplier invoices (02 §2.8) at 1440 and 390 from the seeded demo (09 §1.5: 412 checked from 63
// suppliers, 389 posted, 23 flagged, AED 18,640, INV-20931 in detail); the decisions run in a company
// of their own, so the canonical demo stays untouched.

const main = (page: Page) => page.locator('main:visible');

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

test.describe('Supplier invoices (demo)', () => {
  test('desktop: the October figures, what needs review and INV-20931, as designed', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1, name: 'Supplier invoices' })).toBeVisible();
    await expect(m.getByText('posted to Zoho Books after approval')).toBeVisible();
    const figures = m.getByRole('region', { name: 'Figures for the period' });
    await expect(figures).toContainText('Invoices checked412from 63 suppliers');
    await expect(figures).toContainText('Posted to Zoho Books389');
    await expect(figures).toContainText(
      'Flagged for review239 totals · 6 VAT · 5 duplicates · 3 above quote',
    );
    await expect(figures).toContainText('AED 18,640');
    const review = m.getByRole('region', { name: 'Needs review' });
    await expect(review.locator('a.m-row .m-title')).toHaveText([
      'Gulf Line Haulage',
      'Desert Logistics',
      'Sino Bridge Logistics',
      'MSC Gulf',
      'Emirates Port Services',
    ]);
    await expect(review.locator('a.m-row').nth(0)).toContainText(
      "Total doesn't match linesGulf Line HaulageINV-20931 · AED 5,478.50",
    );
    await expect(review.locator('a.m-row').nth(1)).toContainText('Tax number missing');
    await expect(review.locator('a.m-row').nth(2)).toContainText('Possible duplicate of INV-77310');
    await expect(review.locator('a.m-row').nth(2)).toContainText('USD 1,240.00');
    await expect(review.locator('a.m-row').nth(3)).toContainText('AED 640 above the quoted cost');
    await expect(review).toContainText('14 invoices');
    await expect(review).toContainText('AED 61,204 in total');
    const detail = m.getByRole('region', { name: 'Invoice INV-20931' });
    await expect(detail.getByRole('heading', { name: 'Gulf Line Haulage · INV-20931' })).toBeVisible();
    await expect(detail).toContainText('Received 09:17 by email · shipment KCS-10305 · due 26 Nov');
    await expect(detail.locator('.iv-tile')).toHaveText([
      'Total vs linesAED 2,150 gap',
      'VAT 5%Correct',
      'Supplier tax numberPresent, valid format',
      'DuplicateNone found',
    ]);
    await expect(detail).toContainText('Read from PDF · compared with quote Q-1101 for this shipment');
    const lines = detail.getByRole('table', { name: 'Lines of INV-20931' });
    await expect(lines.getByRole('row', { name: /Haulage Jebel Ali/ })).toContainText('As quoted');
    await expect(lines.getByRole('row', { name: /Waiting time at port/ })).toContainText(
      'Not in quote · bill to customer?',
    );
    await expect(lines.getByRole('row', { name: /Correct total/ })).toContainText('3,328.50');
    await expect(lines.getByRole('row', { name: /Total printed/ })).toContainText(
      '5,478.50AED 2,150 too high',
    );
    // Growth package (D31): the unbilled cost is shown, the action belongs to the Cost Controller.
    const hint = m.getByRole('region', { name: 'Unbilled cost' });
    await expect(hint).toContainText('Al Noor Trading');
    await expect(hint).toContainText('Your Cost Controller would bill this.');
    await expect(detail.getByRole('button', { name: 'Post corrected total' })).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Ask supplier to correct' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('today counts what was checked since midnight', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices?period=today');
    const figures = main(page).getByRole('region', { name: 'Figures for the period' });
    await expect(figures).toContainText('Invoices checked41');
    await expect(figures).toContainText('AED 3,120');
  });

  test('another flag opens on the right; the full list filters', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    await main(page)
      .getByRole('link', { name: /Sino Bridge Logistics/ })
      .click();
    const detail = main(page).getByRole('region', { name: 'Invoice INV-77318' });
    await expect(detail.locator('.iv-tile').nth(3)).toHaveText('DuplicateSame as INV-77310');
    // Its approval was declined (asked the supplier to confirm): nothing left to decide here.
    await expect(detail).toContainText("Waiting for the supplier's answer");
    await page.goto('/app/invoices/all?status=flagged');
    await expect(main(page).getByRole('table', { name: 'Supplier invoices' }).getByRole('row')).toHaveCount(
      6,
    );
    await page.goto('/app/invoices/all?q=Gulf+Line');
    await expect(main(page).getByRole('table', { name: 'Supplier invoices' })).toContainText('INV-20931');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('phone: the money flagged first, INV-20931 open, the rest below', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    const m = main(page);
    await expect(m.getByText('Money flagged before it was paid')).toBeVisible();
    await expect(m.getByText('AED 18,640')).toBeVisible();
    await expect(m.getByRole('link', { name: 'Needs review 5' })).toBeVisible();
    await expect(m.getByRole('link', { name: 'Ready to post 14' })).toBeVisible();
    const card = m.getByRole('region', { name: 'Invoice INV-20931' });
    await expect(card).toContainText('INV-20931 · shipment KCS-10305 · due 26 Nov');
    await expect(card).toContainText('4 h × 150.00 · not in quote · bill to customer?');
    await expect(card.getByRole('button', { name: 'Post corrected total' })).toBeVisible();
    await expect(m.getByRole('heading', { name: 'Also needs review' })).toBeVisible();
    await m.getByRole('link', { name: /Desert Logistics/ }).click();
    await expect(page).toHaveURL(/\/app\/invoices\/[0-9a-f-]{36}$/);
    await expect(main(page).getByRole('region', { name: 'Invoice INV-5521' })).toContainText('Tax number');
    await expect(page.getByRole('link', { name: 'Invoices' }).first()).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
});

/** A company of its own: a Gulf Line Haulage-like invoice flagged by the engine, and two clean ones. */
const company = () =>
  withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Oasis Forwarding' });
    const password = 'invoice-password-123';
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const scope = forTenant(db, systemContext(t.id, newTraceId(), 'accounts_payable_officer'));
    const [supplier] = await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Dune Haulage',
        nameNormalized: 'dune haulage',
        kind: 'supplier',
        country: 'AE',
        trn: '100234567800003',
        emails: ['accounts@dune-haulage.example'],
      })
      .returning({ id: schema.organizations.id });
    const now = new Date();
    const invoice = async (number: string, lines: Array<[string, number, number]>, totalMinor: number) => {
      const [file] = await rawDb(db)
        .insert(schema.files)
        .values({
          tenantId: t.id,
          storageKey: `e2e/${t.id}/${newTraceId()}.pdf`,
          filename: `${number}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 1,
          sha256: newTraceId(),
          source: 'email_attachment',
        })
        .returning({ id: schema.files.id });
      const rows = lines.map(([description, qty, unit]) => ({
        description,
        qty,
        unitPriceMinor: unit,
        amountMinor: qty * unit,
        vatRate: 5,
        vatMinor: Math.round(qty * unit * 0.05),
        chargeCode: 'TRANSPORT_LOCAL',
        shipmentRef: null,
      }));
      const subtotal = rows.reduce((s, l) => s + l.amountMinor, 0);
      const vat = rows.reduce((s, l) => s + l.vatMinor, 0);
      const { id } = await supplierInvoicesRepo.createFromFile(scope, {
        fileId: file!.id,
        documentId: null,
        supplierId: supplier!.id,
        shipmentId: null,
        quoteId: null,
        invoiceNumber: number,
        invoiceNumberNormalized: number.replace(/\D/g, ''),
        invoiceDate: now.toISOString().slice(0, 10),
        dueDate: null,
        currency: 'AED',
        subtotalMinor: subtotal,
        vatMinor: vat,
        totalMinor,
        lines: rows,
        supplierTrn: '100234567800003',
        documentKind: 'invoice',
        extracted: null,
        aiCallId: null,
        receivedAt: now,
      });
      const input: InvoiceInput = {
        supplier: { id: supplier!.id, country: 'AE', trn: '100234567800003', usualCurrency: null },
        trn: '100234567800003',
        invoiceNumber: number,
        invoiceDate: now.toISOString().slice(0, 10),
        currency: 'AED',
        documentKind: 'invoice',
        lines: rows.map((l) => ({ ...l, quantity: l.qty })),
        subtotalMinor: subtotal,
        vatMinor: vat,
        totalMinor,
        fileSha256: null,
      };
      const checks = checkInvoice({ invoice: input, earlier: [], expected: null, rules: DEFAULT_RULES });
      const status = invoiceStatus(input, checks);
      await supplierInvoicesRepo.saveChecks(scope, { invoiceId: id, checks, status, now });
      return { id, status };
    };
    const flagged = await invoice('DH-1001', [['Haulage Jebel Ali → Al Quoz', 2, 120_000]], 452_000);
    await invoice('DH-1002', [['Haulage Jebel Ali → Al Quoz', 1, 90_000]], 94_500);
    await invoice('DH-1003', [['Haulage Jebel Ali → Al Quoz', 1, 70_000]], 73_500);
    const { id: approvalId } = await approvalsRepo.createApproval(
      scope,
      {
        crewRoleKey: 'accounts_payable_officer',
        kind: 'post_supplier_invoice',
        title: "Invoice total doesn't match lines",
        payload: { invoiceIds: [flagged.id] },
        subjectType: 'supplier_invoice',
        subjectId: flagged.id,
        organizationId: supplier!.id,
        idempotencyKey: `post_supplier_invoice:${flagged.id}`,
      },
      { rules: DEFAULT_RULES, now },
    );
    return { tenantId: t.id, email: owner.email, password, invoiceId: flagged.id, approvalId };
  });

const approvalOf = (id: string) =>
  withDb(async (db) => {
    const [row] = await rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.id, id));
    return row!;
  });

test.describe('Supplier invoice decisions', () => {
  test('Post corrected total approves with the computed total and the note', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const c = await company();
    expect(c.invoiceId).toBeTruthy();
    await signedIn(page, c.email, `/app/invoices/${c.invoiceId}`, c.password);
    const detail = main(page).getByRole('region', { name: 'Invoice DH-1001' });
    await expect(detail.locator('.iv-tile').first()).toHaveText('Total vs linesAED 2,000 gap');
    await detail.getByRole('button', { name: 'Post corrected total' }).click();
    const dialog = page.getByRole('dialog', { name: 'Post AED 2,520.00 instead of AED 4,520.00?' });
    await dialog.getByRole('button', { name: 'Post corrected total' }).click();
    await expect(page.getByRole('status')).toContainText('Posting with the corrected total');
    const approval = await approvalOf(c.approvalId);
    expect(approval.status).not.toBe('pending');
    expect(approval.payload).toMatchObject({
      corrections: [{ invoiceId: c.invoiceId, totalMinor: 252_000, note: 'Total did not match the lines' }],
    });
  });

  test('Ask supplier to correct declines the posting and queues the email draft', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const c = await company();
    await signedIn(page, c.email, `/app/invoices/${c.invoiceId}`, c.password);
    await main(page).getByRole('button', { name: 'Ask supplier to correct' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ask Dune Haulage to correct it?' });
    // A double click drafts one email.
    await dialog.getByRole('button', { name: 'Draft the email' }).dblclick();
    await expect(page.getByRole('status')).toContainText('drafting the email to Dune Haulage');
    expect((await approvalOf(c.approvalId)).status).toBe('rejected');
    const jobs = await withDb((db) =>
      rawDb(db).execute(
        sql`select count(*)::int as n from pgboss.job where name = 'invoice.ask_supplier' and data->>'invoiceId' = ${c.invoiceId}`,
      ),
    );
    expect((jobs.rows[0] as { n: number }).n).toBe(1);
  });

  test('Post all prepares today’s batch and approves it after one confirmation', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const c = await company();
    await signedIn(page, c.email, '/app/invoices', c.password);
    const review = main(page).getByRole('region', { name: 'Needs review' });
    await expect(review).toContainText('2 invoices');
    await expect(review).toContainText('AED 1,680 in total');
    await review.getByRole('button', { name: 'Post all' }).click();
    await page
      .getByRole('dialog', { name: /Post 2 invoices to/ })
      .getByRole('button', { name: 'Post all' })
      .click();
    await expect(page.getByRole('status')).toContainText('Posting 2 invoices');
    const batch = await withDb(async (db) => {
      const [row] = await rawDb(db)
        .select()
        .from(schema.approvals)
        .where(
          and(
            eq(schema.approvals.tenantId, c.tenantId),
            eq(schema.approvals.title, 'All checks passed · ready to post 2 invoices'),
          ),
        );
      return row!;
    });
    expect(batch.status).not.toBe('pending');
  });
});

test('Settings › Invoices maps charge codes to accounts', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop layout');
  const c = await company();
  await signedIn(page, c.email, '/app/settings/invoices', c.password);
  const m = main(page);
  await expect(m.getByRole('heading', { level: 1, name: 'Invoices and VAT' })).toBeVisible();
  await m.getByRole('textbox', { name: 'Account for TRANSPORT_LOCAL' }).fill('5100');
  await m.getByRole('textbox', { name: 'Tax code for TRANSPORT_LOCAL' }).fill('VAT5');
  await m.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(m.getByRole('status')).toHaveText('Saved: 1 code mapped');
  await page.reload();
  await expect(m.getByRole('textbox', { name: 'Account for TRANSPORT_LOCAL' })).toHaveValue('5100');
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('upload: a scanned invoice over 1 MB is stored and queued for reading', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop layout');
  const c = await company();
  await signedIn(page, c.email, '/app/invoices', c.password);
  await main(page).getByRole('button', { name: 'Upload invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Upload a supplier invoice' });
  // A 1.5 MB "scan": what Next refused before the body limit was raised.
  const bytes = Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.alloc(1_500_000, 32),
    Buffer.from('\n%%EOF'),
  ]);
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'scan-INV-881.pdf', mimeType: 'application/pdf', buffer: bytes });
  await dialog.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByRole('status')).toContainText('Uploaded.');
  const queued = await withDb(async (db) => {
    const [file] = await rawDb(db)
      .select({ id: schema.files.id, size: schema.files.sizeBytes })
      .from(schema.files)
      .where(and(eq(schema.files.tenantId, c.tenantId), eq(schema.files.filename, 'scan-INV-881.pdf')));
    const jobs = await rawDb(db).execute(
      sql`select count(*)::int as n from pgboss.job where name = 'invoice.process' and data->>'fileId' = ${file!.id}`,
    );
    return { size: file!.size, jobs: (jobs.rows[0] as { n: number }).n };
  });
  expect(queued).toEqual({ size: bytes.length, jobs: 1 });
});
