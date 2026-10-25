import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M9: Settings › Pricing and margins, Rate sheets (import with the column mapping and the row report,
// 02 §2.11.2) and Local charges, at 1440 and 390. Changes run in a company of their own; the demo's
// seeded sheets are only read.

const main = (page: Page) => page.locator('main:visible');

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const password = 'pricing-password-123';
async function company() {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Oasis Forwarding' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await rawDb(db).insert(schema.organizations).values({
      tenantId: t.id,
      name: 'Lufthansa Cargo',
      nameNormalized: 'lufthansa cargo',
      kind: 'carrier',
    });
    return { owner: owner.email };
  });
}

/** An air sheet in "Format A": a title row, the header, four lanes and one bad row. */
async function airSheet(): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Air Nov');
  sheet.addRow(['Air rates, November']);
  sheet.addRow([
    'Origin',
    'Destination',
    'Via',
    'Carrier',
    'Transit days',
    'MIN',
    '-45',
    '+45',
    '+100',
    '+300',
    '+500',
    '+1000',
    'FSC',
    'SSC',
  ]);
  sheet.addRow([
    'DXB',
    'FRA',
    'direct',
    'Lufthansa Cargo',
    1,
    350,
    15.8,
    12.4,
    10.6,
    9.2,
    8.9,
    8.4,
    1.85,
    0.45,
  ]);
  sheet.addRow([
    'DXB',
    'LHR',
    'direct',
    'Lufthansa Cargo',
    1,
    350,
    16.1,
    12.9,
    10.9,
    9.5,
    9.1,
    8.6,
    1.85,
    0.45,
  ]);
  sheet.addRow([
    'DXB',
    'Nairobi',
    'direct',
    'Kenya Airways',
    1,
    300,
    12.0,
    9.8,
    8.1,
    6.9,
    6.6,
    6.2,
    1.85,
    0.45,
  ]);
  sheet.addRow([
    'DXB',
    'Atlantis',
    'direct',
    'Lufthansa Cargo',
    1,
    300,
    12.0,
    9.8,
    8.1,
    6.9,
    6.6,
    6.2,
    1.85,
    0.45,
  ]);
  sheet.addRow([
    'DXB',
    'CDG',
    'direct',
    'Lufthansa Cargo',
    1,
    350,
    15.0,
    12.0,
    10.0,
    9.0,
    8.7,
    8.2,
    1.85,
    0.45,
  ]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

test.describe('Settings › Pricing (M9)', () => {
  test('the demo: three sheets with their status, the margins and the AEDXB charge', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/settings/rate-sheets');
    const sheets = main(page).getByRole('table', { name: 'Rate sheets' });
    await expect(sheets.getByRole('row', { name: /Air rates, October v3/ })).toContainText('214');
    await expect(sheets.getByRole('row', { name: /Air rates, October v3/ })).toContainText('Renew soon');
    await expect(sheets.getByRole('row', { name: /MSC FCL, Q4/ })).toContainText('88');
    await expect(sheets.getByRole('row', { name: /Gulf trucking tariff/ })).toContainText('No expiry');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    await page.goto('/app/settings/pricing');
    await expect(main(page).getByLabel('Default margin')).toHaveValue('14');
    await expect(main(page).getByLabel('Minimum margin')).toHaveValue('10');
    await expect(
      main(page)
        .getByRole('table', { name: 'Margin rules' })
        .getByRole('row', { name: /Al Majid Trading/ }),
    ).toContainText('10%');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    await page.goto('/app/settings/local-charges');
    const airExport = main(page).getByRole('region', { name: 'AEDXB · Air · Export' });
    await expect(airExport).toContainText('Origin handling and documents');
    await expect(airExport).toContainText('AED 350 per shipment');
    await expect(airExport.getByRole('row')).toHaveCount(2);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test('import a sheet: the mapping proposed, four rows in, one reported with its row number', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const { owner } = await company();
    await signedIn(page, owner, '/app/settings/rate-sheets', password);
    const m = main(page);
    await m.locator('input[type="file"]').setInputFiles({
      name: 'air-nov.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await airSheet(),
    });
    await m.getByRole('button', { name: 'Read the sheet' }).click();
    await expect(m.getByLabel('Column Origin is')).toHaveValue('origin');
    await expect(m.getByLabel('Column +300 is')).toHaveValue('break:300');
    await expect(m.getByLabel('Column FSC is')).toHaveValue('fsc');
    await m.getByLabel('Name').fill('Air rates, November');
    await m.getByLabel('Valid to').fill('2026-11-30');
    await m.getByRole('button', { name: 'Import rates' }).click();
    await expect(m.getByRole('status')).toContainText('4 rates imported on 4 lanes');
    await expect(m.getByRole('status')).toContainText('Row 6: Unknown place: Atlantis');
    await m.getByRole('button', { name: 'Done' }).click();
    await expect(
      m.getByRole('table', { name: 'Rate sheets' }).getByRole('row', { name: /Air rates, November/ }),
    ).toContainText('1 rows not imported');

    // The same carrier format next time: the saved mapping is used.
    await m.locator('input[type="file"]').setInputFiles({
      name: 'air-dec.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await airSheet(),
    });
    await m.getByRole('button', { name: 'Read the sheet' }).click();
    await expect(m).toContainText('mapping from the saved template “Air rates, November”');
  });

  test('change the margins and add a customer rule and a local charge', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const { owner } = await company();
    await signedIn(page, owner, '/app/settings/pricing', password);
    const m = main(page);
    await m.getByLabel('Default margin').fill('15');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('status')).toContainText('Saved. The next quote uses it.');
    await page.reload();
    await expect(m.getByLabel('Default margin')).toHaveValue('15');
    // Out of range is refused with the field's message.
    await m.getByLabel('Minimum margin').fill('-3');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('alert').filter({ hasText: 'Some values need a look' })).toBeVisible();
    await expect(m.getByRole('alert').filter({ hasText: 'must be 0 or more' })).toBeVisible();
    await expect(m.getByLabel('Minimum margin')).toHaveValue('-3');

    await m.getByLabel('Applies to').selectOption('mode');
    await m.getByRole('combobox', { name: /^Mode/ }).selectOption('road');
    await m.getByRole('textbox', { name: /^Margin/ }).fill('18');
    await m.getByRole('button', { name: 'Add a rule' }).click();
    await expect(
      m.getByRole('table', { name: 'Margin rules' }).getByRole('row', { name: /Road/ }),
    ).toContainText('18%');

    await page.goto('/app/settings/local-charges');
    await m.getByLabel('Location (UN/LOCODE)').fill('AEJEA');
    await m.getByLabel('Code', { exact: true }).fill('THC');
    await m.getByLabel('Name', { exact: true }).fill('Terminal handling');
    await m.getByLabel('Amount', { exact: true }).fill('650');
    await m.getByRole('button', { name: 'Add the charge' }).click();
    await expect(m.getByRole('region', { name: 'AEJEA · Sea FCL · Import' })).toContainText(
      'AED 650 per shipment',
    );
  });

  test('phone: the pricing settings fit and the nav gives way to the back button', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/settings/pricing');
    await expect(main(page).getByLabel('Default margin')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
      true,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});
