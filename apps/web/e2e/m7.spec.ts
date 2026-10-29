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
  test('desktop: what needs review, the batch to approve and the October figures, as designed', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1, name: 'Supplier invoices' })).toBeVisible();
    await expect(m.getByText('Every line checked by Accounts Payable Officer before you pay')).toBeVisible();
    const tabs = m.getByRole('navigation', { name: 'Views' });
    await expect(tabs.getByRole('link', { name: 'Needs review 5' })).toHaveAttribute('aria-current', 'page');
    await expect(tabs.getByRole('link', { name: 'Ready to post 14' })).toBeVisible();
    const batch = m.getByRole('region', { name: 'Ready to post' });
    await expect(batch).toContainText('14 invoices passed every check · AED 61,204');
    await expect(batch).toContainText("Posted to Zoho Books in today's 16:00 batch once approved");
    await expect(batch.getByRole('button', { name: 'Approve batch' })).toBeVisible();
    const table = m.getByRole('table', { name: 'Supplier invoices' });
    const rows = table.getByRole('row');
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(1)).toContainText('Gulf Line HaulageINV-20931 · KCS-10305');
    await expect(rows.nth(1)).toContainText("Total doesn't match linesAED 2,150 too high");
    await expect(rows.nth(1)).toContainText('AED 5,478.50');
    await expect(rows.nth(1).getByRole('link', { name: 'Review INV-20931' })).toBeVisible();
    await expect(table.getByRole('row', { name: /Desert Logistics/ })).toContainText(
      "Tax number missingVAT can't be reclaimed without it",
    );
    const sino = table.getByRole('row', { name: /Sino Bridge Logistics/ });
    await expect(sino).toContainText('Possible duplicate of INV-77310');
    await expect(sino).toContainText('Asked supplier to confirm');
    await expect(sino).toContainText('USD 1,240.00');
    await expect(sino).toContainText('Waiting for supplier');
    await expect(table.getByRole('row', { name: /MSC Gulf/ })).toContainText('AED 640 above the quoted cost');
    const figures = m.getByRole('region', { name: 'October' });
    await expect(figures).toContainText('Money flagged before it was paidAED 18,640');
    await expect(figures).toContainText('Invoices checked412From 63 suppliers');
    await expect(figures).toContainText('Posted to Zoho Books389');
    await expect(figures).toContainText(
      'Flagged for review239 totals · 6 VAT · 5 duplicates · 3 above quote',
    );
    await expect(figures).toContainText('VAT at riskAED 1,412');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('today counts what was checked since midnight', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices?period=today');
    const figures = main(page).getByRole('region', { name: 'Today' });
    await expect(figures).toContainText('Invoices checked41');
    await expect(figures).toContainText('AED 3,120');
  });

  test('the views, search and filters narrow the list; the old full list lands on its view', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    const m = main(page);
    const table = m.getByRole('table', { name: 'Supplier invoices' });
    await m
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: 'Ready to post 14' })
      .click();
    await expect(page).toHaveURL(/view=ready/);
    await expect(table.getByRole('row')).toHaveCount(11);
    await expect(m.getByText('1–10 of 14')).toBeVisible();
    await expect(table).toContainText('Passed every check');
    await m.getByRole('link', { name: 'Next' }).click();
    await expect(table.getByRole('row')).toHaveCount(5);
    await page.goto('/app/invoices/all?status=flagged');
    await expect(page).toHaveURL(/\/app\/invoices$/);
    await m.getByRole('searchbox', { name: 'Search invoices' }).fill('Gulf Line');
    await m.getByRole('searchbox', { name: 'Search invoices' }).press('Enter');
    await expect(table.getByRole('row')).toHaveCount(2);
    await expect(table).toContainText('INV-20931');
    await page.goto('/app/invoices');
    await m.getByRole('button', { name: 'Issue' }).click();
    await page.getByRole('link', { name: 'VAT or tax number' }).click();
    await expect(page).toHaveURL(/issue=vat/);
    await expect(table).toContainText('Desert Logistics');
    await expect(table).not.toContainText('Gulf Line Haulage');
    await page.goto('/app/invoices?q=%25nothing%25');
    await expect(m.getByText('No invoice matches these filters')).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('desktop: INV-20931, its lines against the quote, the checks and the decision', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    await main(page).getByRole('link', { name: 'Review INV-20931' }).click();
    await expect(page).toHaveURL(/\/app\/invoices\/[0-9a-f-]{36}$/);
    const m = main(page);
    await expect(
      m.getByRole('heading', { level: 1, name: 'Total is AED 2,150 above its lines' }),
    ).toBeVisible();
    await expect(m).toContainText('Needs review');
    await expect(m).toContainText('Received today 09:17 by email');
    await expect(m).toContainText('Due 26 Nov');
    await expect(m).toContainText('KCS-10305 · Al Noor Trading');
    await expect(m).toContainText('Compared with quote Q-1101');
    const lines = m.getByRole('table', { name: 'Lines of INV-20931' });
    await expect(lines.getByRole('row', { name: /Haulage Jebel Ali/ })).toContainText('As quoted');
    await expect(lines.getByRole('row', { name: /Waiting time at port/ })).toContainText(
      'Not in quote · bill to customer?',
    );
    const totals = m.getByRole('definition').filter({ hasText: '3,328.50' });
    await expect(totals).toHaveCount(1);
    await expect(m.getByLabel('Totals')).toContainText('Printed on the invoice5,478.50');
    await expect(m.getByLabel('Totals')).toContainText('Difference+2,150.00');
    const checks = m.getByRole('list', { name: 'Checks' });
    await expect(checks.getByRole('listitem').first()).toContainText("Total doesn't add up.");
    await expect(checks).toContainText('VAT at 5% is correct');
    await expect(checks).toContainText('Supplier tax number present, valid format');
    await expect(checks).toContainText('No duplicate found');
    await expect(m.getByText('As read from the invoice')).toBeVisible();
    // Growth package (D31): the unbilled cost is shown, the action belongs to the Cost Controller.
    const hint = m.getByRole('region', { name: 'Unbilled cost' });
    await expect(hint).toContainText('Al Noor Trading');
    await expect(hint).toContainText('Your Cost Controller would bill this.');
    await expect(m.getByRole('button', { name: 'Post anyway' })).toBeVisible();
    await expect(m.getByRole('button', { name: 'Post corrected total' })).toBeVisible();
    await expect(m.getByRole('button', { name: 'Ask supplier to correct' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('an invoice sent back to the supplier has nothing left to decide', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    await main(page)
      .getByRole('link', { name: /Sino Bridge Logistics/ })
      .first()
      .click();
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1, name: 'Possible duplicate of INV-77310' })).toBeVisible();
    await expect(m).toContainText("Waiting for the supplier's answer");
    await expect(m.getByRole('button', { name: 'Ask supplier to correct' })).toHaveCount(0);
    // The invoice it may repeat is one click away.
    await m.getByRole('heading', { level: 1 }).getByRole('link', { name: 'INV-77310' }).click();
    await expect(page).toHaveURL(/\/app\/invoices\/[0-9a-f-]{36}$/);
    await expect(main(page).getByText('INV-77310').first()).toBeVisible();
    await expect(main(page).getByRole('heading', { level: 1, name: /Sino Bridge Logistics/ })).toBeVisible();
  });

  test('phone: the views, the batch and what needs review; an invoice with its decision below', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.faisal, '/app/invoices');
    const m = main(page);
    const views = m.getByRole('navigation', { name: 'Invoice views' });
    await expect(views.getByRole('link', { name: 'Needs review 5' })).toHaveAttribute('aria-current', 'page');
    await expect(views.getByRole('link', { name: 'Ready 14' })).toBeVisible();
    const batch = m.getByRole('region', { name: 'Ready to post' });
    await expect(batch).toContainText('14 ready to post');
    await expect(batch).toContainText('AED 61,204 · all checks passed');
    await expect(m.getByText('AED 3,120 flagged today')).toBeVisible();
    const list = m.getByRole('region', { name: 'Invoice list' });
    await expect(list.getByRole('link').first()).toContainText(
      "Gulf Line HaulageINV-20931 · received 09:17Total doesn't match linesAED 5,478.50",
    );
    await list.getByRole('link', { name: /Gulf Line Haulage/ }).click();
    await expect(page).toHaveURL(/\/app\/invoices\/[0-9a-f-]{36}$/);
    const d = main(page);
    await expect(
      d.getByRole('heading', { level: 1, name: 'Total is AED 2,150 above its lines' }),
    ).toBeVisible();
    await expect(d).toContainText('KCS-10305 · Al Noor Trading · due 26 Nov');
    await expect(d).toContainText('4 h × 150.00 · not in quote');
    await expect(d).toContainText('Bill the AED 600 waiting time at port?');
    await expect(d.getByLabel('Totals')).toContainText('Total printed on invoiceAED 5,478.50');
    await expect(page.getByRole('button', { name: 'Ask supplier to correct' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Post corrected' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to invoices' })).toBeVisible();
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
    const detail = main(page);
    await expect(
      detail.getByRole('heading', { level: 1, name: 'Total is AED 2,000 above its lines' }),
    ).toBeVisible();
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

  test('Post anyway approves the posting as printed, the failed check confirmed', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const c = await company();
    await signedIn(page, c.email, `/app/invoices/${c.invoiceId}`, c.password);
    await main(page).getByRole('button', { name: 'Post anyway' }).click();
    const dialog = page.getByRole('dialog', { name: 'Post DH-1001 as it is?' });
    await expect(dialog).toContainText('Printed total AED 4,520.00');
    await dialog.getByRole('button', { name: 'Post anyway' }).click();
    await expect(page.getByRole('status')).toContainText('Approved. It is posted in a moment.');
    await expect(page).toHaveURL(new RegExp(`/app/invoices/${c.invoiceId}\\?approved=1$`));
    const approval = await approvalOf(c.approvalId);
    expect(approval.status).not.toBe('pending');
    expect(approval.edited).toBe(false);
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

  test('Approve batch prepares today’s batch and approves it after one confirmation', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    const c = await company();
    await signedIn(page, c.email, '/app/invoices', c.password);
    const bar = main(page).getByRole('region', { name: 'Ready to post' });
    await expect(bar).toContainText('2 invoices passed every check · AED 1,680');
    await bar.getByRole('button', { name: 'Approve batch' }).click();
    await page
      .getByRole('dialog', { name: /Post 2 invoices to/ })
      .getByRole('button', { name: 'Approve batch' })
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
  await expect(m.getByRole('heading', { level: 2, name: 'Charge codes and accounts' })).toBeVisible();
  await m.getByRole('textbox', { name: 'Account for TRANSPORT_LOCAL' }).fill('5100');
  await m.getByRole('textbox', { name: 'Tax code for TRANSPORT_LOCAL' }).fill('VAT5');
  await m.getByRole('button', { name: 'Save the accounts' }).click();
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
