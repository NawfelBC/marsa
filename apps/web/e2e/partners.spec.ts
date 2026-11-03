import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { confirmDialog, DEMO, signedIn, uniqueEmail } from './helpers';

// Settings › Partners (B232): the agents the Procurement Officer asks for rates. The demo's 15 partners
// are read at 1440 and 390 in both themes; adding, changing, removing and importing run in a company of
// its own, and what is saved is exactly what the Procurement Officer's partner selection reads.

const main = (page: Page) => page.locator('main:visible');
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const password = 'partners-password-123';
async function company() {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Royal Test Freight' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    // As /ops creates a company: the hired crew starts in draft-only mode (D9).
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'draft_only' });
    return { owner: owner.email, tenantId: t.id };
  });
}

const partnersOf = (tenantId: string) =>
  withDb((db) =>
    rawDb(db)
      .select({
        name: schema.organizations.name,
        country: schema.organizations.country,
        tags: schema.organizations.tags,
        emails: schema.organizations.emails,
        archivedAt: schema.organizations.archivedAt,
      })
      .from(schema.organizations)
      .where(
        and(eq(schema.organizations.tenantId, tenantId), eq(schema.organizations.kind, 'partner_agent')),
      ),
  );

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    test(`Settings › Partners at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, DEMO.khalid, '/app/settings/partners');
      const m = main(page);
      await expect(m.getByRole('heading', { name: 'Partners' }).first()).toBeVisible();
      // The demo's East Africa agents, as the Nairobi request picks them.
      const list =
        width === 1440 ? m.getByRole('table', { name: 'Partners' }) : m.locator('.only-mobile .group');
      await expect(list).toContainText('Rift Valley Forwarders');
      await expect(list).toContainText('East Africa');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
        true,
      );
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      const path = process.env.RECORD_SCREENSHOTS
        ? `${SCREENSHOTS}partners-${width}-${scheme}.png`
        : testInfo.outputPath(`partners-${width}-${scheme}.png`);
      await page.screenshot({ path, fullPage: true });
      // The form open, as "Add a partner" shows it.
      await page.goto('/app/settings/partners?partner=new#partner-form');
      await expect(m.getByRole('form', { name: 'Add a partner' })).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.screenshot({ path: path.replace('partners-', 'partners-form-'), fullPage: true });
    });
  }
}

test('a partner added, changed and removed is what the Procurement Officer reads', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
  const { owner, tenantId } = await company();
  await signedIn(page, owner, '/app/settings/partners', password);
  const m = main(page);
  // A new company's Procurement Officer is in draft-only mode: the page says nothing reaches partners yet.
  await expect(m.getByText('The Procurement Officer is in draft-only mode')).toBeVisible();
  await expect(m.getByText('No partners yet.')).toBeVisible();

  await m.getByRole('link', { name: 'Add a partner' }).click();
  const form = m.getByRole('form', { name: 'Add a partner' });
  await form.getByLabel('Name').fill('Kilimanjaro Cargo');
  await form.getByLabel('Country').fill('Atlantis');
  await form.getByLabel('Also covers').fill('East Africa, Narnia');
  await form.getByLabel('Emails').fill('rates@kilimanjaro.example');
  await form.getByRole('button', { name: 'Add the partner' }).click();
  await expect(form.getByText('A country, like KE or Kenya')).toBeVisible();
  await expect(form.getByText('Unknown country or region: Narnia')).toBeVisible();
  // What was typed is still there after the refusal.
  await expect(form.getByLabel('Name')).toHaveValue('Kilimanjaro Cargo');

  await form.getByLabel('Country').fill('Tanzania');
  await form.getByLabel('Also covers').fill('East Africa, KE');
  await form.getByLabel('Customs clearance').check();
  await form.getByLabel('Door delivery').check();
  await form.getByLabel('Preferred: asked first').check();
  await form.getByRole('button', { name: 'Add the partner' }).click();
  await expect(form.getByRole('status')).toContainText('Saved');
  await page.goto('/app/settings/partners');
  const table = m.getByRole('table', { name: 'Partners' });
  await expect(table.getByRole('row', { name: /Kilimanjaro Cargo/ })).toContainText('Tanzania');
  await expect(table.getByRole('row', { name: /Kilimanjaro Cargo/ })).toContainText('East Africa, Kenya');
  await expect(table.getByRole('row', { name: /Kilimanjaro Cargo/ })).toContainText(
    'Customs clearance, Door delivery',
  );
  expect(await partnersOf(tenantId)).toEqual([
    {
      name: 'Kilimanjaro Cargo',
      country: 'TZ',
      tags: ['east_africa', 'KE', 'customs', 'door_delivery', 'preferred'],
      emails: ['rates@kilimanjaro.example'],
      archivedAt: null,
    },
  ]);

  await table.getByRole('link', { name: 'Edit Kilimanjaro Cargo' }).click();
  const edit = m.getByRole('form', { name: 'Change Kilimanjaro Cargo' });
  await expect(edit.getByLabel('Also covers')).toHaveValue('East Africa, Kenya');
  await edit.getByLabel('Door delivery').uncheck();
  await edit.getByLabel('Emails').fill('quotes@kilimanjaro.example, ops@kilimanjaro.example');
  await edit.getByRole('button', { name: 'Save the partner' }).click();
  await expect(edit.getByRole('status')).toContainText('Saved');
  expect((await partnersOf(tenantId))[0]).toMatchObject({
    tags: ['east_africa', 'KE', 'customs', 'preferred'],
    emails: ['quotes@kilimanjaro.example', 'ops@kilimanjaro.example'],
  });

  await m.getByRole('button', { name: 'Remove from the list' }).click();
  await confirmDialog(page, 'Remove from the list');
  await expect(m.getByText('No partners yet.')).toBeVisible();
  expect((await partnersOf(tenantId))[0]!.archivedAt).not.toBeNull();
});

test('a spreadsheet of partners: rows added, the bad ones named with their line', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
  const { owner, tenantId } = await company();
  await signedIn(page, owner, '/app/settings/partners', password);
  const m = main(page);
  const importForm = m.getByRole('form', { name: 'Import partners' });
  await expect(importForm.getByRole('button', { name: 'Import partners' })).toBeDisabled();
  await expect(importForm.getByRole('link', { name: 'Download the template' })).toHaveAttribute(
    'download',
    'partners-template.csv',
  );
  const csv = [
    'Partner name;Country;Covers;Services;Email;Preferred',
    'Nairobi Freight Partners;KE;"East Africa, TZ";customs, door delivery;rates@nfp.example;yes',
    'Sino Bridge Logistics;China;;;quotes@sinobridge.example;',
    'No Email Co;OM;;;;',
  ].join('\r\n');
  await importForm.locator('input[type="file"]').setInputFiles({
    name: 'agents.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(importForm).toContainText('agents.csv');
  await importForm.getByRole('button', { name: 'Import partners' }).click();
  await expect(importForm.getByRole('status')).toContainText('2 added, 0 updated, 1 not imported.');
  await expect(importForm.getByRole('list', { name: 'Rows not imported' })).toContainText(
    'Line 4: No Email Co: At least one email: the rate requests go there',
  );
  await page.goto('/app/settings/partners');
  await expect(m.getByRole('table', { name: 'Partners' })).toContainText('Sino Bridge Logistics');
  expect((await partnersOf(tenantId)).map((p) => [p.name, p.country, p.tags]).sort()).toEqual([
    ['Nairobi Freight Partners', 'KE', ['east_africa', 'TZ', 'customs', 'door_delivery', 'preferred']],
    ['Sino Bridge Logistics', 'CN', []],
  ]);
});

test('staff without settings rights see the list, not the forms', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one width is enough for the rule');
  // Staff without settings rights see the list and no form.
  await signedIn(page, DEMO.joseph, '/app/settings/partners');
  const m = main(page);
  await expect(m.getByRole('table', { name: 'Partners' })).toContainText('Rift Valley Forwarders');
  await expect(m.getByRole('link', { name: 'Add a partner' })).toHaveCount(0);
  await expect(m.getByRole('form', { name: 'Import partners' })).toHaveCount(0);
});
