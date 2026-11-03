import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// The shipment's document viewer, "Mark verified" and "Not needed" (02 §2.6, §3.3), the full activity
// page with notes and @mentions, and History (02 §2.13), on a company of its own. Both widths.

const password = 'shipment-docs-password-1';
const main = (page: Page) => page.locator('main:visible');
const field = (value: string, confidence: number) => ({
  value,
  confidence,
  source: { quote: value, page: 1 },
});

async function company() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Docs Freight', package: 'core' });
    const email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Khalid Test' });
    const reema = await createTestUser(db, t.id, {
      role: 'staff',
      department: 'operations',
      name: 'Reema Nasser',
    });
    const [s] = await rawDb(db)
      .insert(schema.shipments)
      .values({
        tenantId: t.id,
        ref: 'SD-1001',
        mode: 'sea_fcl',
        direction: 'import',
        stage: 'in_transit',
        originName: 'Ningbo',
        destinationName: 'Jebel Ali',
      })
      .returning({ id: schema.shipments.id });
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `e2e/${randomUUID()}.pdf`,
        filename: 'CI-4471.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        sha256: randomUUID(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    const [doc] = await rawDb(db)
      .insert(schema.documents)
      .values({
        tenantId: t.id,
        fileId: file!.id,
        shipmentId: s!.id,
        docType: 'commercial_invoice',
        status: 'extracted',
        pageStart: 1,
        pageEnd: 1,
        extracted: { invoiceNumber: field('CI-4471', 0.98), totalAmount: field('18,900.00', 0.52) },
      })
      .returning({ id: schema.documents.id });
    await rawDb(db)
      .insert(schema.documentRequirements)
      .values([
        {
          tenantId: t.id,
          shipmentId: s!.id,
          docType: 'commercial_invoice',
          label: 'Commercial invoice',
          requiredForStage: 'customs',
          status: 'received',
          documentId: doc!.id,
        },
        {
          tenantId: t.id,
          shipmentId: s!.id,
          docType: 'packing_list',
          label: 'Packing list',
          requiredForStage: 'customs',
          status: 'missing',
        },
      ]);
    return { email, tenantId: t.id, reemaId: reema.id };
  } finally {
    await db.close();
  }
}

async function mentionsOf(tenantId: string, userId: string) {
  const db = testDb();
  try {
    return await rawDb(db)
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.tenantId, tenantId),
          eq(schema.notifications.userId, userId),
          eq(schema.notifications.kind, 'mention'),
        ),
      );
  } finally {
    await db.close();
  }
}

test('documents: read values with their confidence, Mark verified, Not needed with a reason', async ({
  page,
}) => {
  const c = await company();
  await signedIn(page, c.email, '/app/shipments/SD-1001', password);
  await main(page)
    .getByRole('link', { name: /Commercial invoice/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/app\/shipments\/SD-1001\/documents\//);
  await expect(main(page).getByText('CI-4471', { exact: true })).toBeVisible();
  await expect(main(page).getByText('98%')).toBeVisible();
  // Below the review threshold: marked unclear.
  await expect(main(page).getByText('52% · unclear')).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);
  await page.locator('button:visible', { hasText: 'Mark verified' }).click();
  await expect(main(page).getByText(/Verified by Khalid Test/)).toBeVisible();
  await expect(page.locator('button:visible', { hasText: 'Mark verified' })).toHaveCount(0);

  await page.goto('/app/shipments/SD-1001?tab=documents');
  await main(page)
    .getByRole('link', { name: /Packing list/ })
    .first()
    .click();
  await main(page).getByRole('button', { name: 'Mark not needed' }).click();
  // The reason is required.
  await expect(page).toHaveURL(/\/documents\//);
  await main(page).getByLabel('Not needed for this shipment?').fill('Shipper sends it with the cargo');
  await main(page).getByRole('button', { name: 'Mark not needed' }).click();
  await expect(
    main(page).getByText('Marked not needed by Khalid Test: Shipper sends it with the cargo'),
  ).toBeVisible();
});

test('activity: every event, a note that tells the colleague it mentions, and the shipment history', async ({
  page,
}) => {
  const c = await company();
  await signedIn(page, c.email, '/app/shipments/SD-1001', password);
  await main(page)
    .getByRole('link', { name: /^See all( · add a note)?$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/app\/shipments\/SD-1001(\/activity|\?tab=activity)/);
  await main(page).getByLabel('Add a note').fill('@Reema the shipper will call about the invoice');
  await main(page).getByRole('button', { name: 'Add note' }).click();
  await expect(
    main(page).getByText('the shipper will call about the invoice', { exact: false }).first(),
  ).toBeVisible();
  await expect(main(page).getByText('Khalid Test added a note').first()).toBeVisible();
  await expect.poll(async () => (await mentionsOf(c.tenantId, c.reemaId)).length).toBe(1);
  expect((await mentionsOf(c.tenantId, c.reemaId))[0]).toMatchObject({
    title: 'Khalid Test mentioned you on SD-1001',
    link: '/app/shipments/SD-1001/activity',
  });
  // History lists the audit entries of the shipment, the note among them.
  await page.reload();
  await expect(main(page).getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(main(page).getByRole('list', { name: 'History' })).toContainText('Khalid Test added a note');
});

test('a stored file may be framed by Marsa itself only', async ({ request }) => {
  const res = await request.get(`/api/files/${randomUUID()}`);
  expect(res.status()).toBe(404);
  const page = await request.get('/login');
  expect(page.headers()['content-security-policy']).toContain("frame-src 'self'");
});

test('tabs: Overview sums up, Documents, Emails and Activity show their own content', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the phone layout has no tabs; it shows every section');
  const c = await company();
  await signedIn(page, c.email, '/app/shipments/SD-1001', password);
  const tabs = main(page).getByRole('navigation', { name: 'Shipment sections' });
  const documents = main(page).getByRole('region', { name: 'Documents' });
  const emails = main(page).getByRole('region', { name: 'Linked emails' });
  await expect(documents).toBeVisible();
  await expect(emails).toBeVisible();
  // The overview links to each full list.
  await expect(documents.getByRole('link', { name: /^See all \d+ documents/ })).toBeVisible();

  await tabs.getByRole('link', { name: /Documents/ }).click();
  await expect(page).toHaveURL(/\?tab=documents$/);
  await expect(tabs.getByRole('link', { name: /Documents/ })).toHaveAttribute('aria-current', 'page');
  await expect(tabs.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current', 'page');
  await expect(documents).toBeVisible();
  await expect(emails).toHaveCount(0);

  await tabs.getByRole('link', { name: /Emails/ }).click();
  await expect(page).toHaveURL(/\?tab=emails$/);
  await expect(tabs.getByRole('link', { name: /Emails/ })).toHaveAttribute('aria-current', 'page');
  await expect(emails.getByRole('heading', { name: 'Emails' })).toBeVisible();
  await expect(documents).toHaveCount(0);

  // Activity stays under the shipment's own header, with the note form and the history.
  await tabs.getByRole('link', { name: 'Activity' }).click();
  await expect(page).toHaveURL(/\?tab=activity$/);
  await expect(tabs.getByRole('link', { name: 'Activity' })).toHaveAttribute('aria-current', 'page');
  await expect(main(page).getByLabel('Add a note')).toBeVisible();
  await expect(documents).toHaveCount(0);

  // An unknown tab falls back to the overview.
  await page.goto('/app/shipments/SD-1001?tab=nope');
  await expect(tabs.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(documents).toBeVisible();
  await expect(emails).toBeVisible();
});
