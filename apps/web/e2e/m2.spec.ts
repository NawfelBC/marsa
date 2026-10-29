import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { DEMO_CANONICAL } from '@marsa/fixtures';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M2 gate (11-milestones.md): with seed v2 the three screens show the 09 §1.5 fixed points at 1440 and
// 390, empty tenants show empty states, and navigation works at both widths.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

/** The visible main region of the current layout. */
const main = (page: Page) => page.locator('main:visible');

async function noSeriousA11yIssues(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
  ).toEqual([]);
}

test.describe('Home (09 §1.5)', () => {
  test('shows the canonical numbers, decisions, activity and shipments', async ({ page }) => {
    await signedIn(page, DEMO.faisal);
    await expect(page).toHaveURL(/\/app$/);
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('Good morning, Faisal');
    await expect(m).toContainText(
      isMobile(page)
        ? '571 tasks handled since 07:00. 7 need your decision.'
        : 'Your crew handled 571 tasks since 07:00. 7 need your decision.',
    );
    await expect(m).toContainText('571');
    await expect(m).toContainText('23');
    await expect(m).toContainText('227');
    await expect(m).toContainText('AED 3,120 flagged');
    if (isMobile(page)) {
      await expect(m.getByRole('link', { name: 'Review 7 approvals' })).toBeVisible();
      await expect(m).toContainText('12 min median reply');
      await expect(m.getByRole('link', { name: 'See all' })).toHaveAttribute('href', '/app/approvals');
      const waiting = m.getByRole('region', { name: 'Waiting for you' });
      for (const title of DEMO_CANONICAL.missionControl.waitingForDecision.slice(0, 3))
        await expect(waiting).toContainText(title);
      await expect(
        page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }),
      ).toContainText('7');
    } else {
      await expect(m).toContainText('+12% vs last');
      await expect(m).toContainText('86%');
      await expect(m.getByRole('link', { name: 'Start reviewing' })).toHaveAttribute(
        'href',
        '/app/approvals',
      );
      await expect(
        page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Crew/ }),
      ).toContainText('8 working');
      await expect(m).toContainText('Median first reply 12 min · 17 within 30 min');
      await expect(m).toContainText('186 documents · 41 invoices');
      await expect(m).toContainText('4 mismatches');
      const decisions = m.getByRole('region', { name: 'Waiting for you' });
      for (const title of DEMO_CANONICAL.missionControl.waitingForDecision)
        await expect(decisions).toContainText(title);
      const activity = m.getByRole('region', { name: 'Crew activity' });
      for (const line of DEMO_CANONICAL.missionControl.activity) await expect(activity).toContainText(line);
      const attention = m.getByRole('region', { name: 'Shipments needing attention' });
      const refs = await attention.locator('tbody tr td:first-child').allInnerTexts();
      expect(refs).toEqual([...DEMO_CANONICAL.missionControl.needingAttention]);
      await expect(attention).toContainText('Commercial invoice missing');
      await expect(attention).toContainText('At Batha border');
      await expect(
        page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Approvals/ }),
      ).toContainText('7');
    }
    await noSeriousA11yIssues(page);
  });

  test('the period switch shows the week and the month', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the switch is on the desktop card');
    await signedIn(page, DEMO.faisal);
    await page.getByRole('group', { name: 'Period' }).getByRole('link', { name: 'Week' }).click();
    await expect(page).toHaveURL(/period=week/);
    await expect(main(page)).toContainText('Tasks handled this week');
    await expect(main(page)).toContainText('vs last week');
  });
});

test.describe('Navigation', () => {
  test('moves between the screens with the sidebar or the tab bar', async ({ page }) => {
    await signedIn(page, DEMO.faisal);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('link', { name: 'Shipments' }).click();
    await expect(page).toHaveURL(/\/app\/shipments$/);
    await expect(nav.getByRole('link', { name: 'Shipments' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: /Approvals/ }).click();
    await expect(page).toHaveURL(/\/app\/approvals$/);
    await expect(main(page)).toContainText('Quote ready: Air DXB → FRA');
    if (isMobile(page)) {
      await nav.getByRole('link', { name: 'More' }).click();
      await expect(page).toHaveURL(/\/app\/more$/);
      // PhoneMore: the Reports row names last week's report.
      await expect(main(page).getByRole('link', { name: /Reports/ })).toContainText('Week 43');
      await nav.getByRole('link', { name: 'Home' }).click();
    } else {
      await nav.getByRole('link', { name: 'Home' }).click();
    }
    await expect(page).toHaveURL(/\/app$/);
  });

  test('the avatar menu offers the profile and sign out', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the avatar menu is in the desktop top bar');
    await signedIn(page, DEMO.faisal);
    await page.getByRole('button', { name: /Account menu, Faisal Rahman/ }).click();
    const menu = page.getByRole('region', { name: 'Account' });
    await expect(menu).toContainText('Operations Manager · Kanzara Cargo Services');
    await menu.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('Shipments list (09 §1.5)', () => {
  test('shows the view counts and the first page in the canonical order', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/shipments');
    const m = main(page);
    const views = m.getByRole('navigation', { name: 'Views' });
    if (isMobile(page)) {
      for (const text of ['Active 142', 'Needs attention 4', 'Arriving 38', 'Departing 29'])
        await expect(views).toContainText(text);
      for (const ref of DEMO_CANONICAL.shipments.firstPage)
        await expect(m.getByText(ref, { exact: true })).toBeVisible();
    } else {
      await expect(m.getByRole('heading', { level: 1 })).toHaveText('Shipments');
      for (const text of [
        'Active 142',
        'Needs attention 4',
        'Arriving this week 38',
        'Departing this week 29',
      ])
        await expect(views).toContainText(text);
      await expect(views.getByRole('link', { name: /^Active/ })).toHaveAttribute('aria-current', 'page');
      await expect(m).toContainText('Documents complete 91%');
      const refs = await m.locator('table tbody tr td:first-child').allInnerTexts();
      expect(refs).toEqual([...DEMO_CANONICAL.shipments.firstPage]);
      await expect(m).toContainText('1–10 of 142');
      await m.getByRole('link', { name: 'Next' }).click();
      await expect(page).toHaveURL(/page=2/);
      await expect(m).toContainText('11–20 of 142');
    }
    await noSeriousA11yIssues(page);
  });

  test('filters combine and live in the URL', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the filter bar is the desktop table');
    await signedIn(page, DEMO.faisal, '/app/shipments');
    const m = main(page);
    await m.getByRole('button', { name: 'Mode' }).click();
    await m.getByRole('region', { name: 'Mode filter' }).getByRole('link', { name: 'Air' }).click();
    await expect(page).toHaveURL(/mode=air/);
    for (const mode of await m.locator('table tbody tr td:nth-child(3)').allInnerTexts())
      expect(mode).toBe('Air');
    await m
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: /Needs attention/ })
      .click();
    await expect(page).toHaveURL(/mode=air.*attention=1|attention=1.*mode=air/);
    expect(await m.locator('table tbody tr td:first-child').allInnerTexts()).toEqual(['KCS-10377']);
    // The week views list what their counts count.
    await page.goto('/app/shipments');
    await m
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: /Arriving this week/ })
      .click();
    await expect(page).toHaveURL(/week=arriving/);
    await expect(m).toContainText('1–10 of 38');
    // A container number finds its shipment.
    await page.goto('/app/shipments?q=mscu%206612083');
    expect(await m.locator('table tbody tr td:first-child').allInnerTexts()).toEqual(['KCS-10318']);
    await page.goto('/app/shipments?q=zzz-nothing');
    await expect(m).toContainText('No shipment matches these filters');
    // Wildcards are searched literally.
    await page.goto('/app/shipments?q=%25');
    await expect(m).toContainText('No shipment matches these filters');
    // Mode + customer + needs attention combine.
    const alNoor = await withDb(async (db) => {
      const [row] = await rawDb(db)
        .select({ id: schema.organizations.id })
        .from(schema.organizations)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.organizations.tenantId))
        .where(
          and(eq(schema.tenants.slug, 'kanzara-cargo'), eq(schema.organizations.name, 'Al Noor Trading LLC')),
        );
      return row!.id;
    });
    await page.goto(`/app/shipments?mode=sea&customer=${alNoor}&attention=1`);
    expect(await m.locator('table tbody tr td:first-child').allInnerTexts()).toEqual(['KCS-10318']);
    await page.goto(`/app/shipments?mode=sea&customer=${alNoor}`);
    const refs = await m.locator('table tbody tr td:first-child').allInnerTexts();
    expect(refs).toContain('KCS-10318');
    expect(refs).toContain('KCS-10322');
    for (const customer of await m.locator('table tbody tr td:nth-child(2)').allInnerTexts()) {
      expect(customer).toBe('Al Noor Trading');
    }
  });

  test('exports the current filter to Excel', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await signedIn(page, DEMO.faisal, '/app/shipments');
    const response = await page.request.get('/app/shipments/export?mode=road');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('spreadsheetml');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await response.body()) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet('Shipments')!;
    const modes = new Set<string>();
    sheet.eachRow((row, n) => {
      if (n > 1) modes.add(String(row.getCell(3).value));
    });
    expect([...modes]).toEqual(['Road']);
    // Every page of the filter, the same rows as the list.
    await page.goto('/app/shipments?mode=road');
    const total = Number(
      /of (\d+)/.exec(
        (await main(page)
          .getByText(/^\d+–\d+ of \d+$/)
          .innerText()) ?? '',
      )?.[1],
    );
    expect(sheet.rowCount - 1).toBe(total);
  });
});

test.describe('Shipment detail KCS-10318 (09 §1.5)', () => {
  test('shows the journey, documents, chase, parties, money and emails', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/shipments/KCS-10318');
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('Ningbo → Jebel Ali');
    await expect(m).toContainText('Commercial invoice missing');
    await expect(m).toContainText('5 of 7');
    // The desktop shows each document's whole line; the phone the part after "Checked · ".
    const lines = isMobile(page)
      ? [
          'Matches booking',
          '1,240 cartons, 18,900 kg',
          'Missing',
          'China origin',
          'Received from MSC',
          'Not due yet',
        ]
      : [
          'Checked · matches booking',
          'Checked · 1,240 cartons, 18,900 kg',
          'Missing · needed for customs',
          'Checked · China origin',
          'Received from MSC · today 08:12',
          'Not due yet · needed for customs',
        ];
    for (const line of lines) await expect(m.getByRole('region', { name: 'Documents' })).toContainText(line);
    await expect(m).toContainText('Our container MSCU 6612083 arrives in Jebel Ali on 29 October.');
    await expect(m).toContainText('Ningbo Hengda Export Co.');
    await expect(m).toContainText('Sino Bridge Logistics');
    await expect(m).toContainText('AED 14,250');
    await expect(m).toContainText('AED 11,980');
    await expect(m).toContainText('AED 2,270 · 15.9%');
    await expect(m).toContainText('23 linked');
    await expect(m).toContainText('Draft: chase for commercial invoice');
    if (isMobile(page)) {
      const bar = page.getByRole('group', { name: 'Actions' });
      await expect(bar.getByRole('link', { name: 'Edit chase' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Approve & send chase' })).toBeVisible();
      // The current step and the key date under the progress bar.
      await expect(m.getByRole('region', { name: 'Progress' })).toContainText('At sea · on time');
      await expect(m.getByRole('region', { name: 'Progress' })).toContainText('ETA 29 Oct');
    } else {
      await expect(
        m.getByRole('region', { name: 'Next step' }).getByRole('button', { name: 'Approve & send chase' }),
      ).toBeVisible();
      // The blocked step's caption (the phone shows the steps as a bar).
      await expect(m.getByRole('list', { name: 'Progress' })).toContainText('needs invoice');
      await expect(m.getByRole('button', { name: 'Open in CargoWise' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    }
    await noSeriousA11yIssues(page);
  });

  test('a document opens as a PDF; another tenant’s file is a 404', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    await signedIn(page, DEMO.faisal, '/app/shipments/KCS-10318');
    // The row opens the document viewer (02 §2.6); the file itself is behind "Open the file".
    await main(page)
      .getByRole('region', { name: 'Documents' })
      .getByRole('link', { name: /Bill of Lading/ })
      .click();
    await expect(page).toHaveURL(/\/app\/shipments\/KCS-10318\/documents\//);
    const href = await main(page).getByRole('link', { name: 'Open the file' }).getAttribute('href');
    expect(href).toMatch(/^\/api\/files\/[0-9a-f-]+$/);
    const pdf = await page.request.get(href!);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toBe('application/pdf');
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
    const foreign = await withDb(async (db) => {
      const other = await createTestTenant(db);
      const [file] = await rawDb(db)
        .insert(schema.files)
        .values({
          tenantId: other.id,
          storageKey: `test/${other.id}/secret.pdf`,
          filename: 'secret.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1,
          sha256: 'x',
          source: 'upload',
        })
        .returning({ id: schema.files.id });
      return file!.id;
    });
    expect((await page.request.get(`/api/files/${foreign}`)).status()).toBe(404);
    expect((await page.request.get('/api/files/not-a-uuid')).status()).toBe(404);
  });

  test('an unknown ref is a 404', async ({ page }) => {
    await signedIn(page, DEMO.faisal);
    expect((await page.goto('/app/shipments/KCS-99999'))?.status()).toBe(404);
  });
});

test.describe('New shipment', () => {
  test('creates a shipment with its document checklist', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    // Its own tenant: writes never touch the canonical demo data other tests read.
    const owner = await withDb(async (db) => {
      const tenant = await createTestTenant(db);
      await rawDb(db)
        .insert(schema.organizations)
        .values({
          tenantId: tenant.id,
          name: 'Horizon Foods',
          nameNormalized: 'horizon foods',
          kind: 'customer',
          roles: ['customer'],
          country: 'AE',
        });
      return createTestUser(db, tenant.id, {
        role: 'owner',
        email: uniqueEmail('new-shipment'),
        password: 'owner-password-123',
      });
    });
    await signedIn(page, owner.email, '/app/shipments/new', 'owner-password-123');
    await page.getByLabel('Customer').selectOption({ label: 'Horizon Foods' });
    await main(page).getByLabel('Mode').selectOption('air');
    await page.getByLabel('Direction').selectOption('import');
    await page.getByLabel('Origin code').fill('DEFRA');
    await page.getByLabel('Origin', { exact: true }).fill('Frankfurt');
    await page.getByLabel('Destination code').fill('AEDXB');
    await page.getByLabel('Destination', { exact: true }).fill('Dubai');
    await page.getByLabel('AWB number').fill('17612345676');
    await page.getByRole('button', { name: 'Create shipment' }).click();
    await expect(page.getByText('This AWB number fails its check digit.')).toBeVisible();
    await page.getByLabel('AWB number').fill('17612345675');
    await page.getByRole('button', { name: 'Create shipment' }).click();
    await expect(page).toHaveURL(/\/app\/shipments\/[A-Z0-9]+-\d+$/);
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1 })).toHaveText('Frankfurt → Dubai');
    await expect(m).toContainText('Air waybill');
    await expect(m).toContainText('Commercial invoice');
    // Both submissions are in the request log with the user, tenant and page (07 §4.2).
    const requests = await withDb((db) =>
      rawDb(db)
        .select()
        .from(schema.requestLog)
        .where(
          and(
            eq(schema.requestLog.tenantId, owner.tenantId!),
            eq(schema.requestLog.path, '/app/shipments/new'),
          ),
        ),
    );
    expect(requests.map((r) => [r.method, r.status, r.userId]).sort()).toEqual([
      ['POST', 200, owner.id],
      ['POST', 303, owner.id],
    ]);
    expect(requests.every((r) => r.traceId.length === 26 && r.durationMs !== null)).toBe(true);
  });
});

test.describe('Package and role rules', () => {
  test('Quotes is hidden on the Core package', async ({ page }) => {
    const owner = await withDb(async (db) => {
      const tenant = await createTestTenant(db, { package: 'core' });
      return createTestUser(db, tenant.id, {
        role: 'owner',
        email: uniqueEmail('core-owner'),
        password: 'owner-password-123',
      });
    });
    await signedIn(page, owner.email, undefined, 'owner-password-123');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Shipments' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Quotes' })).toHaveCount(0);
    expect((await page.goto('/app/quotes'))?.status()).toBe(404);
  });

  test('money is hidden from operations staff when the tenant says so', async ({ page }) => {
    const { staff, ref } = await withDb(async (db) => {
      const tenant = await createTestTenant(db, {
        settings: { display: { showFinancialsToOperations: false } },
      });
      const staffUser = await createTestUser(db, tenant.id, {
        role: 'staff',
        department: 'operations',
        email: uniqueEmail('ops-staff'),
        password: 'staff-password-123',
      });
      const [shipment] = await rawDb(db)
        .insert(schema.shipments)
        .values({
          tenantId: tenant.id,
          ref: `M-${Date.now()}`,
          mode: 'air',
          direction: 'import',
          stage: 'in_transit',
        })
        .returning({ id: schema.shipments.id, ref: schema.shipments.ref });
      await rawDb(db).insert(schema.shipmentFinancials).values({
        tenantId: tenant.id,
        shipmentId: shipment!.id,
        billedTotalMinor: 100_000,
        costTotalMinor: 80_000,
        marginMinor: 20_000,
      });
      return { staff: staffUser, ref: shipment!.ref };
    });
    await signedIn(page, staff.email, `/app/shipments/${ref}`, 'staff-password-123');
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Money on this shipment')).toHaveCount(0);
  });
});

test.describe('Empty tenant', () => {
  test('a new company sees friendly empty states', async ({ page }) => {
    const owner = await withDb(async (db) => {
      const tenant = await createTestTenant(db, { name: 'Empty Forwarder' });
      return createTestUser(db, tenant.id, {
        role: 'owner',
        email: uniqueEmail('empty-owner'),
        password: 'owner-password-123',
      });
    });
    await signedIn(page, owner.email, undefined, 'owner-password-123');
    await expect(page).toHaveURL(/\/app$/);
    await expect(main(page)).toContainText('Your crew starts working as soon as your mailbox is connected');
    await expect(main(page)).toContainText('Nothing is waiting for your decision.');
    await page.goto('/app/shipments');
    await expect(main(page)).toContainText('No shipments yet');
    await expect(page.locator('body')).toContainText('0 active');
  });
});
