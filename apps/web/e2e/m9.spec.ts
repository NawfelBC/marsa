import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { E2E_NOW } from './env';
import { confirmDialog, DEMO, signedIn, uniqueEmail } from './helpers';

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
async function company({ withCarrier = true } = {}) {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Oasis Forwarding' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    if (withCarrier)
      await rawDb(db).insert(schema.organizations).values({
        tenantId: t.id,
        name: 'Lufthansa Cargo',
        nameNormalized: 'lufthansa cargo',
        kind: 'carrier',
      });
    return { owner: owner.email, tenantId: t.id };
  });
}

// The web server's local storage (STORAGE_LOCAL_PATH defaults to ./storage at the repo root).
const STORAGE = fileURLToPath(new URL('../../../storage/', import.meta.url));

/** A spreadsheet that came by email and the Documentation Officer read as a rate sheet. */
async function emailedSheet(tenantId: string, filename: string, bytes: Buffer) {
  const storageKey = `e2e/${randomUUID()}/${filename}`;
  await mkdir(dirname(`${STORAGE}${storageKey}`), { recursive: true });
  await writeFile(`${STORAGE}${storageKey}`, bytes);
  await withDb(async (db) => {
    const [file] = await rawDb(db)
      .insert(schema.files)
      .values({
        tenantId,
        storageKey,
        filename,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: bytes.length,
        sha256: randomUUID(),
        source: 'email_attachment',
      })
      .returning({ id: schema.files.id });
    await rawDb(db).insert(schema.documents).values({ tenantId, fileId: file!.id, docType: 'rate_sheet' });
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
    await expect(main(page).getByRole('textbox', { name: 'Minimum margin' })).toHaveValue('10');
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

  test("a new company's first sheet adds the carriers it names, and its rates keep them", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const { owner, tenantId } = await company({ withCarrier: false });
    await signedIn(page, owner, '/app/settings/rate-sheets', password);
    const m = main(page);
    await m.locator('input[type="file"]').setInputFiles({
      name: 'air-nov.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await airSheet(),
    });
    await m.getByRole('button', { name: 'Read the sheet' }).click();
    await m.getByLabel('Name').fill('Air rates, November');
    await m.getByLabel('Valid to').fill('2026-11-30');
    await m.getByRole('button', { name: 'Import rates' }).click();
    await expect(m.getByRole('status')).toContainText('4 rates imported on 4 lanes');
    const linked = await withDb(async (db) => {
      const carriers = await rawDb(db)
        .select({ id: schema.organizations.id, name: schema.organizations.name })
        .from(schema.organizations)
        .where(and(eq(schema.organizations.tenantId, tenantId), eq(schema.organizations.kind, 'carrier')));
      const rates = await rawDb(db)
        .select({ carrierId: schema.rates.carrierId, notes: schema.rates.notes })
        .from(schema.rates)
        .where(eq(schema.rates.tenantId, tenantId));
      return { carriers, rates };
    });
    expect(linked.carriers.map((c) => c.name).sort()).toEqual(['Kenya Airways', 'Lufthansa Cargo']);
    const ids = new Set(linked.carriers.map((c) => c.id));
    expect(linked.rates.length).toBeGreaterThan(0);
    for (const r of linked.rates) {
      expect(ids.has(r.carrierId!)).toBe(true);
      expect(r.notes).toBeNull();
    }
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
    const csv = await page.request.get(
      (await m.getByRole('link', { name: 'Download the list' }).getAttribute('href'))!,
    );
    expect(csv.headers()['content-type']).toContain('text/csv');
    expect(await csv.text()).toContain('"6","Unknown place: Atlantis"');
    await m.getByRole('button', { name: 'Done' }).click();
    await expect(
      m.getByRole('table', { name: 'Rate sheets' }).getByRole('row', { name: /Air rates, November/ }),
    ).toContainText('1 rows not imported');

    // The sheet opens on its rates as imported: price, breaks, minimum and surcharges; a place by its name.
    await m
      .getByRole('table', { name: 'Rate sheets' })
      .getByRole('link', { name: 'Air rates, November', exact: true })
      .click();
    await expect(m.getByRole('heading', { name: 'Air rates, November', level: 2 })).toBeVisible();
    await expect(m.getByRole('link', { name: '1 row, as a CSV to fix' })).toBeVisible();
    const rows = m.getByRole('table', { name: 'Rates on Air rates, November' }).getByRole('row');
    await expect(rows).toHaveCount(5);
    const fra = rows.filter({ hasText: 'DEFRA' });
    await expect(fra).toContainText('Lufthansa Cargo');
    await expect(fra).toContainText('/kg');
    await expect(fra).toContainText('+45 kg 12.40');
    await expect(fra).toContainText('Min AED 350.00');
    await expect(fra).toContainText('FSC');
    // Every column fits the settings panel: nothing hides off its right edge.
    expect(
      await m
        .getByRole('group', { name: 'Rates on this sheet' })
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await m.getByRole('searchbox', { name: 'Search this sheet' }).fill('nairobi');
    await m.getByRole('button', { name: 'Search' }).click();
    await expect(rows).toHaveCount(2);
    await expect(m).toContainText('1 rate matching “nairobi”');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
      true,
    );
    await page.goto('/app/settings/rate-sheets');

    // The same carrier format next time: the saved mapping is used.
    await m.locator('input[type="file"]').setInputFiles({
      name: 'air-dec.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await airSheet(),
    });
    await m.getByRole('button', { name: 'Read the sheet' }).click();
    await expect(m).toContainText('mapping from the saved template “Air rates, November”');
    // Forgetting the mapping: the next sheet in this format is mapped by hand again.
    await page.goto('/app/settings/rate-sheets');
    const mappings = m.getByRole('table', { name: 'Saved column mappings' });
    // A misclick asks first: Cancel keeps the mapping.
    await mappings.getByRole('button', { name: 'Forget the mapping Air rates, November' }).click();
    await expect(page.getByRole('dialog')).toContainText('Forget the mapping Air rates, November?');
    await confirmDialog(page, 'Cancel');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(mappings).toContainText('Air rates, November');
    await mappings.getByRole('button', { name: 'Forget the mapping Air rates, November' }).click();
    await confirmDialog(page, 'Forget');
    await expect(m.getByRole('region', { name: 'Saved column mappings' })).toHaveCount(0);
  });

  test('a sheet from an email, replaced by a new version, then stopped; a teammate only reads', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const { owner, tenantId } = await company();
    await emailedSheet(tenantId, 'air-feb.xlsx', await airSheet());
    await signedIn(page, owner, '/app/settings/rate-sheets', password);
    const m = main(page);
    await expect(m).toContainText('Or use a sheet that came by email');
    await m.getByRole('button', { name: 'Use this: air-feb.xlsx' }).click();
    await expect(m.getByLabel('Column Origin is')).toHaveValue('origin');
    await m.getByLabel('Name').fill('Air rates, Feb');
    await m.getByLabel('Valid to').fill('2026-12-31');
    await m.getByRole('button', { name: 'Import rates' }).click();
    await expect(m.getByRole('status')).toContainText('4 rates imported on 4 lanes');
    await m.getByRole('button', { name: 'Done' }).click();
    const sheets = m.getByRole('table', { name: 'Rate sheets' });
    await expect(sheets.getByRole('row', { name: /Air rates, Feb/ })).toContainText('Current');

    // Replace: the form starts from the old sheet, which stops when the new one starts (same day: now).
    await sheets.getByRole('link', { name: 'Replace Air rates, Feb' }).click();
    const replace = m.getByRole('region', { name: 'Replace Air rates, Feb' });
    await expect(replace).toBeVisible();
    await replace.locator('input[type="file"]').setInputFiles({
      name: 'air-mar.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await airSheet(),
    });
    await replace.getByRole('button', { name: 'Read the sheet' }).click();
    await expect(replace.getByLabel('Name')).toHaveValue('Air rates, Feb');
    await expect(replace).toContainText('Air rates, Feb stops when this sheet starts.');
    await replace.getByLabel('Name').fill('Air rates, Mar');
    await replace.getByLabel('Valid to').fill('2026-12-31');
    await replace.getByRole('button', { name: 'Import rates' }).click();
    // The replaced sheet has stopped, so the card is a plain import again, still showing the result.
    await expect(m.getByRole('status')).toContainText('4 rates imported');
    await m.getByRole('button', { name: 'Done' }).click();
    await expect(page).toHaveURL(/\/app\/settings\/rate-sheets$/);
    await expect(m.getByRole('region', { name: 'Import a rate sheet' })).toBeVisible();
    await expect(sheets.getByRole('row', { name: /Air rates, Feb/ })).toContainText('Expired');
    await expect(sheets.getByRole('link', { name: 'Replace Air rates, Feb' })).toHaveCount(0);
    await expect(sheets.getByRole('row', { name: /Air rates, Mar/ })).toContainText('Current');

    // Stop using: asks first, then the sheet is expired and has no actions left.
    await sheets.getByRole('button', { name: 'Stop using Air rates, Mar' }).click();
    await expect(page.getByRole('dialog')).toContainText('Stop using Air rates, Mar?');
    await confirmDialog(page, 'Stop using');
    await expect(sheets.getByRole('row', { name: /Air rates, Mar/ })).toContainText('Expired');
    await expect(sheets.getByRole('button', { name: 'Stop using Air rates, Mar' })).toHaveCount(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    // A teammate outside sales management sees the sheets and who can change them, and no actions.
    const teammate = await withDb((db) =>
      createTestUser(db, tenantId, {
        role: 'staff',
        department: 'operations',
        email: uniqueEmail('ops'),
        password,
      }),
    );
    await page.context().clearCookies();
    await signedIn(page, teammate.email, '/app/settings/rate-sheets', password);
    await expect(m).toContainText(
      'Only the owner or a sales manager can import, replace or stop a rate sheet.',
    );
    await expect(m.getByRole('region', { name: 'Import a rate sheet' })).toHaveCount(0);
    await expect(m.getByRole('link', { name: /^Replace / })).toHaveCount(0);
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
    await m.getByRole('textbox', { name: 'Minimum margin' }).fill('-3');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('alert').filter({ hasText: 'Some values need a look' })).toBeVisible();
    await expect(m.getByRole('alert').filter({ hasText: 'must be 0 or more' })).toBeVisible();
    await expect(m.getByRole('textbox', { name: 'Minimum margin' })).toHaveValue('-3');

    await m.getByRole('link', { name: 'Add a rule' }).click();
    await m.getByLabel('Applies to').selectOption('mode');
    await m.getByRole('combobox', { name: /^Mode/ }).selectOption('road');
    await m.getByRole('textbox', { name: /^Margin/ }).fill('18');
    await m.getByRole('button', { name: 'Add the rule' }).click();
    await expect(
      m.getByRole('table', { name: 'Margin rules' }).getByRole('row', { name: /Road/ }),
    ).toContainText('18%');

    await page.goto('/app/settings/local-charges');
    await m.getByRole('link', { name: 'Add a charge' }).click();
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

/** A company with two quotes sent last week (one to win, one to lose) and a quotes mailbox. */
async function salesCompany() {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Falcon Freight' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const raw = rawDb(db);
    const [customer] = await raw
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Sands Electronics LLC',
        nameNormalized: 'sands electronics',
        kind: 'customer',
        roles: ['customer'],
      })
      .returning({ id: schema.organizations.id });
    await raw.insert(schema.contacts).values({
      tenantId: t.id,
      organizationId: customer!.id,
      name: 'Omar Saeed',
      email: 'omar@sands.example',
      isPrimary: true,
    });
    const [connection] = await raw
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Demo mailbox' })
      .returning({ id: schema.connections.id });
    await raw.insert(schema.mailboxes).values({
      tenantId: t.id,
      connectionId: connection!.id,
      address: 'quotes@falcon.example',
      purpose: 'quotes',
    });
    const sent = new Date(Date.parse(E2E_NOW) - 3 * 86_400_000);
    const quote = (number: string, total: number) => ({
      tenantId: t.id,
      number,
      customerId: customer!.id,
      mode: 'air' as const,
      direction: 'export' as const,
      originCode: 'AEDXB',
      originName: 'Dubai',
      destinationCode: 'GBLHR',
      destinationName: 'London',
      options: [
        { id: 'A', label: 'Option A · direct', totalMinor: total, currency: 'AED', transitDays: 1 },
        {
          id: 'B',
          label: 'Option B · via Doha',
          totalMinor: total - 40_000,
          currency: 'AED',
          transitDays: 2,
        },
      ],
      status: 'sent' as const,
      sentAt: sent,
      requestReceivedAt: new Date(sent.getTime() - 600_000),
      firstReplySeconds: 600,
      sourceChannel: 'email' as const,
    });
    const rows = await raw
      .insert(schema.quotes)
      .values([quote('Q-2001', 410_000), quote('Q-2002', 520_000)])
      .returning({ id: schema.quotes.id, number: schema.quotes.number });
    return {
      owner: owner.email,
      win: rows.find((r) => r.number === 'Q-2001')!.id,
      lose: rows.find((r) => r.number === 'Q-2002')!.id,
    };
  });
}

test.describe('Quotes (M9)', () => {
  test('the list: October figures, its views and their rows', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/quotes');
    const m = main(page);
    await expect(m.getByRole('heading', { name: 'Quotes', level: 1 })).toBeVisible();
    await expect(m).toContainText('October: 386 requests · median first reply 14 min · win rate 27%');
    const figures = m.getByRole('region', { name: 'October' });
    await expect(figures).toContainText('Median first reply14 minwas 3 h 20 min before Marsa');
    await expect(figures).toContainText('Win rate27%+6 points vs September');
    await expect(figures.getByRole('img', { name: 'Under 30 min: 34% won' })).toBeVisible();
    await expect(figures.getByRole('img', { name: '30 min – 2 h: 22% won' })).toBeVisible();
    await expect(figures.getByRole('img', { name: 'Over 2 h: 11% won' })).toBeVisible();

    const views = m.getByRole('navigation', { name: 'Views' });
    await expect(views.getByRole('link', { name: 'Waiting for approval 3' })).toBeVisible();
    await expect(views.getByRole('link', { name: 'Won in October 104' })).toBeVisible();
    await expect(views.getByRole('link', { name: 'Lost in October 41' })).toBeVisible();
    const table = m.getByRole('table', { name: 'Quotes' });

    await views.getByRole('link', { name: /^Waiting for approval/ }).click();
    await expect(table.getByRole('row')).toHaveCount(4);
    const alMajid = table.getByRole('row', { name: /Al Majid Trading/ });
    for (const text of ['Q-1194 · 480 kg', 'Dubai → Frankfurt · Air', 'AED 5,816', 'Waiting for approval'])
      await expect(alMajid).toContainText(text);
    await expect(alMajid).toContainText('Pricing Officer');
    const horizon = table.getByRole('row', { name: /Horizon Foods/ });
    await expect(horizon).toContainText('Jebel Ali → Nairobi door · Sea');
    await expect(horizon).toContainText('Waiting for partner rates · 3 of 4 rates in');
    await expect(horizon).toContainText('Procurement Officer');

    await views.getByRole('link', { name: /^Followed up/ }).click();
    const bluewave = table.getByRole('row', { name: /Bluewave Textiles .*Q-1182/ });
    await expect(bluewave).toContainText('Jebel Ali → Riyadh · Road');
    await expect(bluewave).toContainText('Follow-up drafted');
    await expect(bluewave).toContainText('Sales Coordinator');
    const gulf = table.getByRole('row', { name: /Gulf Steel Works/ });
    await expect(gulf).toContainText('Customer asked for 2nd option');
    await expect(gulf).toContainText('Jebel Ali → Dammam · Breakbulk');

    await views.getByRole('link', { name: /^Won in October/ }).click();
    await expect(table.getByRole('row').nth(1)).toContainText('Al Noor Trading');
    await expect(table.getByRole('row').nth(1)).toContainText('Booked today');
    await expect(table.getByRole('row').nth(1)).toContainText('Jebel Ali → Mombasa · LCL');
    await expect(table.getByRole('row').nth(1)).toContainText('AED 2,480');
    await expect(m).toContainText('1–10 of 104');

    await views.getByRole('link', { name: /^Lost in October/ }).click();
    await expect(m).toContainText('41 lost in October. Top reason: price (24), then transit time (9).');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    // A row that waits on you opens the decision.
    await views.getByRole('link', { name: /^Waiting for approval/ }).click();
    await table.getByRole('link', { name: /Al Majid Trading/ }).click();
    await expect(page).toHaveURL(/\/app\/approvals\/[0-9a-f-]+$/);
    await page.goto('/app/quotes?period=week');
    await expect(
      m.getByRole('group', { name: 'Period' }).getByRole('link', { name: 'Week' }),
    ).toHaveAttribute('aria-current', 'true');
    await expect(m.getByRole('region', { name: 'This week' })).toBeVisible();
    await expect(m.getByRole('navigation', { name: 'Views' })).toContainText('Won this week');
  });

  test('phone: the figures, the stages, follow-ups and quiet customers', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/quotes');
    const m = main(page);
    await expect(m.getByRole('definition').nth(0)).toHaveText('386');
    await expect(m.getByRole('definition').nth(1)).toHaveText('14 min');
    await expect(m.getByRole('definition').nth(2)).toHaveText('27%');
    const stages = m.getByRole('navigation', { name: 'Quote status' });
    await expect(stages.getByRole('link', { name: 'Waiting 3' })).toHaveAttribute('aria-current', 'page');
    await expect(m.getByRole('link', { name: /Al Majid Trading/ }).first()).toContainText('AED 5,816');
    await expect(m.getByRole('region', { name: 'Needs a follow-up' })).toContainText('Follow-up drafted');
    await expect(m.getByRole('region', { name: 'Customers gone quiet' })).toContainText(
      'Al Fajr Building Materials',
    );
    await expect(page.getByRole('link', { name: 'New quote' })).toBeVisible();
    await stages.getByRole('link', { name: /^Won 104/ }).click();
    await expect(page).toHaveURL(/view=won/);
    await expect(m.getByRole('link', { name: /Al Noor Trading/ }).first()).toContainText('Booked today');
    await stages.getByRole('link', { name: /^Lost 41/ }).click();
    await expect(m).toContainText('41 lost in October. Top reason: price (24), then transit time (9).');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
      true,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

  test('all quotes and one quote: the list, its search, Q-1194 in detail', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    await signedIn(page, DEMO.khalid, '/app/quotes/all?q=Q-1194');
    const m = main(page);
    const table = m.getByRole('table', { name: 'Quotes' });
    await expect(table.getByRole('row')).toHaveCount(2);
    // Waiting for approval: the row opens the decision, which links the quote's own page.
    await table.getByRole('link', { name: /Q-1194/ }).click();
    await expect(page).toHaveURL(/\/app\/approvals\/[0-9a-f-]+$/);
    await main(page).getByRole('link', { name: 'Q-1194' }).first().click();
    await expect(m.getByRole('heading', { name: 'Air freight, Dubai → Frankfurt', level: 1 })).toBeVisible();
    await expect(m.getByRole('link', { name: 'Al Majid Trading' })).toBeVisible();
    await expect(m.getByRole('region', { name: 'Next step' })).toContainText('Send the quote to');
    await expect(m.getByRole('list', { name: 'Quote status' })).toContainText('Waiting for approval');
    const options = m.getByRole('table', { name: 'Options and breakdown' });
    await expect(options.getByRole('row', { name: /Price to customer/ })).toContainText('AED 6,692');
    await expect(options.getByRole('row', { name: /Price to customer/ })).toContainText('AED 5,816');
    await expect(m.getByRole('region', { name: 'Conversation' })).toContainText(
      'pls quote air freight DXB to Frankfurt',
    );
    const next = m.getByRole('region', { name: 'Next step' });
    await expect(next.getByRole('button', { name: 'Approve & send' })).toBeVisible();
    await expect(next.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', /\/app\/approvals\//);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    // Horizon Foods: the partner rates so far.
    await page.goto('/app/quotes/all?q=Horizon&filter=drafted');
    await table.getByRole('link').first().click();
    const rates = m.getByRole('region', { name: 'Supplier rates' });
    await expect(rates).toContainText('RR-1001 · 3 of 4 in');
    await expect(rates.getByRole('row', { name: /Nairobi Freight Partners/ })).toContainText('USD 2,840');
    await expect(rates.getByRole('row', { name: /Nairobi Freight Partners/ })).toContainText('Recommended');
    await expect(rates.getByRole('row', { name: /Rift Valley Forwarders/ })).toContainText('Waiting');
  });

  test('on a phone, the partner rates are a list that fits the screen', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the phone layout');
    await signedIn(page, DEMO.khalid, '/app/quotes/all?q=Horizon&filter=drafted');
    const m = main(page);
    await m
      .getByRole('link', { name: /Horizon Foods Q-/ })
      .first()
      .click();
    const list = m.getByRole('list', { name: /^Offers/ }).first();
    await expect(list.getByRole('listitem').filter({ hasText: 'Nairobi Freight Partners' })).toContainText(
      'USD 2,840',
    );
    await expect(list.getByRole('listitem').filter({ hasText: 'Nairobi Freight Partners' })).toContainText(
      'Recommended',
    );
    await expect(list.getByRole('listitem').filter({ hasText: 'Rift Valley Forwarders' })).toContainText(
      'Waiting',
    );
    // Every chip inside the screen, not behind a sideways scroll.
    const width = page.viewportSize()!.width;
    for (const chip of await list.locator('.badge').all()) {
      const box = (await chip.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });

  test('mark won opens a booking; mark lost records the reason', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const c = await salesCompany();
    await signedIn(page, c.owner, `/app/quotes/${c.lose}`, password);
    const m = main(page);
    await m.getByRole('button', { name: 'Mark as lost' }).click();
    const lost = page.getByRole('dialog', { name: 'Mark this quote lost?' });
    await lost.getByLabel('Why was it lost?').selectOption('price');
    await lost.getByRole('button', { name: 'Mark lost' }).click();
    await expect(m.getByRole('status')).toContainText('Marked lost.');
    await expect(m.getByRole('list', { name: 'Quote status' })).toContainText('Lost on price');
    await expect(m.getByRole('button', { name: 'Mark as lost' })).toHaveCount(0);

    await page.goto(`/app/quotes/${c.win}`);
    await m.getByRole('button', { name: 'Mark as won' }).click();
    const won = page.getByRole('dialog', { name: 'Mark this quote won?' });
    await won
      .getByLabel('Option the customer took')
      .selectOption({ label: 'Option B · via Doha · AED 3,700' });
    await won.getByRole('button', { name: 'Mark won' }).click();
    await expect(m.getByRole('status')).toContainText(/Marked won\. Shipment T[A-Z0-9]+-10001 is open\./);
    await expect(m.getByRole('list', { name: 'Quote status' })).toContainText('Won');
    await expect(
      m
        .getByRole('table', { name: 'Options and breakdown' })
        .getByRole('columnheader', { name: /Option B · via Doha · taken/ }),
    ).toBeVisible();
    await expect(
      m.getByRole('complementary', { name: 'About this quote' }).getByRole('link', { name: /-10001$/ }),
    ).toBeVisible();
  });

  test('new quote: typed in, stored as the request, then priced by the pipeline', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const c = await salesCompany();
    await signedIn(page, c.owner, '/app/quotes/new', password);
    const m = main(page);
    await m.getByRole('button', { name: 'Create draft' }).click();
    // The browser's own required checks stop an empty form; the server's messages back them up.
    await expect(page).toHaveURL(/\/app\/quotes\/new$/);
    await m.getByLabel('Customer').selectOption({ label: 'Sands Electronics' });
    await m.getByRole('group', { name: 'Mode' }).getByRole('radio', { name: 'Air' }).check();
    await m.getByLabel('From', { exact: true }).fill('Dubai');
    await m.getByLabel('To', { exact: true }).fill('Frankfurt');
    // Refused by the server (too short a cargo): what was typed stays.
    await m.getByRole('textbox', { name: 'Cargo', exact: true }).fill('ab');
    await m.getByRole('button', { name: 'Create draft' }).click();
    await expect(m.getByText('Describe the cargo: pieces, size and weight')).toBeVisible();
    await expect(m.getByLabel('From', { exact: true })).toHaveValue('Dubai');
    await expect(m.getByLabel('To', { exact: true })).toHaveValue('Frankfurt');
    await expect(m.getByRole('group', { name: 'Mode' }).getByRole('radio', { name: 'Air' })).toBeChecked();
    await m
      .getByRole('textbox', { name: 'Cargo', exact: true })
      .fill('2 pallets 120x80x110 cm, 380 kg, phone accessories');
    await m.getByRole('button', { name: 'Create draft' }).click();
    await expect(page).toHaveURL(/\/app\/quotes\/[0-9a-f-]{36}$/);
    await expect(m.getByRole('link', { name: 'Sands Electronics' })).toBeVisible();
    await expect(m.getByRole('region', { name: 'Conversation' })).toContainText(
      'Air freight from Dubai to Frankfurt.',
    );
    await expect(m.getByRole('complementary', { name: 'About this quote' })).toContainText('Entered by hand');
    await expect(m.getByRole('list', { name: 'Quote status' })).toContainText('Being drafted');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
});
