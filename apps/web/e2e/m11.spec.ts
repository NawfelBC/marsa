import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { expect, test, type Page } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { E2E_NOW } from './env';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M11: the Cost Controller's findings on a shipment page and its billing approval, at 1440 and 390.
// Changes run in a company of their own; the demo is only read.

const main = (page: Page) => page.locator('main:visible');
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

const password = 'finance-password-123';
const DAY = 86_400_000;

/** A delivered shipment whose waiting time was never billed, as the Cost Controller left it. */
async function moneyCompany() {
  const db = testDb();
  try {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Logistics' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const now = Date.parse(E2E_NOW);
    const [org] = await raw
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Al Noor Trading LLC',
        nameNormalized: 'al noor trading',
        kind: 'customer',
      })
      .returning({ id: schema.organizations.id });
    const ref = `DHW-${Math.floor(Math.random() * 90_000) + 10_000}`;
    const [ship] = await raw
      .insert(schema.shipments)
      .values({
        tenantId: t.id,
        ref,
        mode: 'road',
        direction: 'import',
        stage: 'delivered',
        customerId: org!.id,
        ata: new Date(now - 8 * DAY),
      })
      .returning({ id: schema.shipments.id });
    await raw.insert(schema.shipmentFinancials).values({
      tenantId: t.id,
      shipmentId: ship!.id,
      currency: 'AED',
      costTotalMinor: 317_000,
      billedTotalMinor: 295_000,
      marginMinor: -22_000,
      markupPercent: -6.9,
      grossMarginPercent: -7.5,
      unbilledItems: [],
      computedAt: new Date(now - DAY),
    });
    const finding = {
      chargeCode: 'WAITING',
      description: 'Waiting time at port',
      amountMinor: 60_000,
      currency: 'AED',
    };
    await raw.insert(schema.checks).values({
      tenantId: t.id,
      kind: 'unbilled_cost',
      subjectType: 'shipment',
      subjectId: ship!.id,
      field: 'WAITING',
      result: 'warn',
      severity: 'warn',
      message: 'Waiting time at port is a cost on this shipment and was never billed',
      details: finding,
    });
    const payload = {
      shipmentId: ship!.id,
      customerId: org!.id,
      customerInvoiceId: null,
      chargeCode: 'WAITING',
      description: 'Waiting time at port',
      amountMinor: 60_000,
      currency: 'AED',
      costIds: [],
    };
    const [approval] = await raw
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'cost_controller',
        kind: 'bill_unbilled_cost',
        title: 'Bill AED 600 of waiting time at port to Al Noor Trading',
        summary: `AED 600 of waiting time at port is a real cost on ${ref}.`,
        priority: 'normal',
        status: 'pending',
        payload,
        originalPayload: payload,
        evidence: {
          shipmentRef: ref,
          costTotalMinor: 317_000,
          billedTotalMinor: 295_000,
          markupPercent: -6.9,
        },
        shipmentId: ship!.id,
        amountMinor: 60_000,
        currency: 'AED',
        requiredRole: 'staff',
        assignedDepartment: 'finance',
        idempotencyKey: `bill_unbilled_cost:${ship!.id}:WAITING`,
        traceId: crypto.randomUUID(),
      })
      .returning({ id: schema.approvals.id });
    const reminderPayload = {
      customerId: org!.id,
      invoiceIds: [crypto.randomUUID()],
      cadenceStep: 2,
      message: {
        channel: 'email',
        to: [{ email: 'accounts@alnoor.example', name: 'Accounts', contactId: null }],
        cc: [],
        subject: 'Al Noor Trading: overdue invoices',
        body: 'Dear Accounts,\n\nKCS-INV-27101 (AED 12,400.00) is now 14 days overdue.\n\nReema Haddad',
        language: 'en',
        attachments: [],
        fromMailboxId: null,
        inReplyToMessageId: null,
      },
    };
    const [reminder] = await raw
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'credit_controller',
        kind: 'send_payment_reminder',
        title: 'Firm payment reminder to Al Noor Trading: AED 12,400.00 overdue',
        summary: '1 invoice overdue, the oldest by 14 days',
        priority: 'normal',
        status: 'pending',
        payload: reminderPayload,
        originalPayload: reminderPayload,
        evidence: {
          step: 'firm',
          invoices: [
            {
              number: 'KCS-INV-27101',
              dueDate: '2026-10-13',
              daysOverdue: 14,
              balanceMinor: 1_240_000,
              currency: 'AED',
            },
          ],
          overCreditLimit: true,
        },
        organizationId: org!.id,
        amountMinor: 1_240_000,
        currency: 'AED',
        requiredRole: 'staff',
        assignedDepartment: 'finance',
        idempotencyKey: `send_payment_reminder:${org!.id}:2:e2e`,
        traceId: crypto.randomUUID(),
      })
      .returning({ id: schema.approvals.id });
    return { owner: owner.email, ref, approval: approval!.id, reminder: reminder!.id };
  } finally {
    await db.close();
  }
}

test.describe('Cost Controller (M11)', () => {
  test('the shipment page shows the unbilled cost, its billing and "Check money now"', async ({ page }) => {
    const c = await moneyCompany();
    await signedIn(page, c.owner, `/app/shipments/${c.ref}`, password);
    const m = main(page);
    const findings = m.getByRole('list', { name: 'Money findings' });
    await expect(findings).toContainText('Waiting time at port: AED 600 never billed');
    await findings.getByRole('link', { name: 'Review billing' }).click();
    await expect(page).toHaveURL(new RegExp(c.approval));
    const detail = main(page);
    await expect(detail).toContainText('Bill AED 600 of waiting time at port to Al Noor Trading');
    await expect(detail.getByText('To bill')).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Approve & bill' }).first()).toBeVisible();

    await page.goto(`/app/shipments/${c.ref}`);
    const check = main(page).getByRole('button', { name: 'Check money now' });
    await check.click();
    await expect(main(page).getByRole('status')).toContainText('The Cost Controller is looking');
    await noSideScroll(page);
    await axe(page);
  });

  test('a payment reminder shows the invoices it covers', async ({ page }) => {
    const c = await moneyCompany();
    await signedIn(page, c.owner, `/app/approvals/${c.reminder}`, password);
    const m = main(page);
    await expect(m).toContainText('Firm payment reminder to Al Noor Trading: AED 12,400.00 overdue');
    const table = m.getByRole('table', { name: 'Overdue invoices in this reminder' });
    await expect(table.getByRole('row').nth(1)).toContainText('KCS-INV-27101');
    await expect(table.getByRole('row').nth(1)).toContainText('AED 12,400.00');
    await expect(m).toContainText('The account is over its credit limit.');
    await noSideScroll(page);
    await axe(page);
  });
});

/** A Full-package company with Al Fajr's tender: one in review with lanes, one waiting for its columns. */
async function tenderCompany() {
  const db = testDb();
  try {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Logistics', package: 'full' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await raw
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'tender_analyst', enabled: true, mode: 'normal' });
    const [org] = await raw
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Al Fajr Building Materials LLC',
        nameNormalized: 'al fajr',
        kind: 'customer',
        roles: ['customer'],
      })
      .returning({ id: schema.organizations.id });
    const [file] = await raw
      .insert(schema.files)
      .values({
        tenantId: t.id,
        storageKey: `e2e/${t.id}/${crypto.randomUUID()}.xlsx`,
        filename: 'Al Fajr tender 2027.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 1000,
        sha256: crypto.randomUUID(),
        source: 'upload',
      })
      .returning({ id: schema.files.id });
    const headers = ['Lane ID', 'Origin City', 'Origin Country', 'Destination', 'Equipment', 'Your rate USD'];
    const mapping = {
      sheet: 'Sea Freight 2027',
      headerRow: 3,
      columns: { origin: 1, originCountry: 2, destination: 3, equipment: 4 },
      prices: [{ column: 5, band: null }],
      defaultMode: 'sea_fcl',
    };
    const state = {
      sheets: [
        {
          name: 'Sea Freight 2027',
          headerRow: 3,
          headers,
          rows: 154,
          preview: [['L001', 'Shanghai', 'China', 'Jebel Ali', "40'HC", '']],
          top: [
            ['Al Fajr Building Materials - Annual Sea Freight Tender 2027'],
            ['Please quote all-in ocean freight per container.'],
            ['Return by 15 November 2026'],
            headers,
            ['L001', 'Shanghai', 'China', 'Jebel Ali', "40'HC", ''],
          ],
        },
      ],
      suggestions: [
        { sheet: 'Sea Freight 2027', confidence: { '1': 0.97, '3': 0.95, '5': 0.93 }, notes: null },
      ],
      mappings: [mapping],
      confirmed: false,
    };
    const [review] = await raw
      .insert(schema.tenders)
      .values({
        tenantId: t.id,
        customerId: org!.id,
        name: 'Annual sea freight tender 2027',
        fileId: file!.id,
        outputFileId: file!.id,
        status: 'review',
        sheetMapping: { ...state, confirmed: true },
        currency: 'USD',
        laneCount: 3,
        pricedCount: 2,
        gapCount: 1,
      })
      .returning({ id: schema.tenders.id });
    const lane = (row: number, over: Record<string, unknown>) => ({
      tenantId: t.id,
      tenderId: review!.id,
      sheet: 'Sea Freight 2027',
      rowIndex: row,
      originText: 'Shanghai',
      destinationText: 'Jebel Ali',
      originCode: 'CNSHA',
      destinationCode: 'AEJEA',
      mode: 'sea_fcl' as const,
      equipment: "40'HC",
      currency: 'USD',
      ...over,
    });
    await raw.insert(schema.tenderLanes).values([
      lane(5, {
        source: 'rate_sheet',
        sellPriceMinor: 230_300,
        costPriceMinor: 202_000,
        prices: [{ column: 5, band: null, sellMinor: 230_300, costMinor: 202_000 }],
        notes: 'MSC · valid to 2 November 2026',
        rateValidTo: '2026-11-02',
        transitDays: 18,
      }),
      lane(6, {
        originText: 'Ningbo',
        originCode: 'CNNGB',
        equipment: "20'GP",
        source: 'rate_sheet',
        sellPriceMinor: 139_100,
        costPriceMinor: 122_000,
        prices: [{ column: 5, band: null, sellMinor: 139_100, costMinor: 122_000 }],
        notes: 'MSC · valid to 2 November 2026',
        rateValidTo: '2026-11-02',
        transitDays: 19,
      }),
      lane(7, {
        destinationText: 'Khalifa Port',
        destinationCode: 'AEKHL',
        source: 'gap',
        gapReason: 'no_rate',
        currency: null,
        notes: 'No rate for this lane',
      }),
    ]);
    const [mappingReview] = await raw
      .insert(schema.tenders)
      .values({
        tenantId: t.id,
        customerId: org!.id,
        name: 'Second tender',
        fileId: file!.id,
        status: 'mapping_review',
        sheetMapping: state,
        currency: 'USD',
        laneCount: 150,
      })
      .returning({ id: schema.tenders.id });
    return { owner: owner.email, review: review!.id, mapping: mappingReview!.id };
  } finally {
    await db.close();
  }
}

test.describe('Tender Analyst (M11)', () => {
  test('the tenders list and the review grid: views, gaps grouped, a price edited in place', async ({
    page,
  }) => {
    const c = await tenderCompany();
    await signedIn(page, c.owner, '/app/tenders', password);
    const m = main(page);
    const desktop = test.info().project.name === 'desktop';
    if (desktop) {
      const rows = m.getByRole('table', { name: 'Tenders' }).getByRole('row');
      const row = rows.filter({ hasText: 'Annual sea freight tender 2027' });
      await expect(row).toContainText('Ready for review');
      await expect(row).toContainText('2 of 3');
      await expect(row).toContainText('Sea FCL · into Jebel Ali · USD');
      await expect(m.getByRole('link', { name: 'Open 2' })).toHaveAttribute('aria-current', 'page');
      await expect(m.getByRole('region', { name: 'Upload a tender workbook' })).toContainText(
        'Drop a tender workbook here',
      );
      await expect(
        page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tenders' }),
      ).toBeVisible();
    } else await expect(m.getByRole('link', { name: /Annual sea freight tender 2027/ })).toBeVisible();
    await noSideScroll(page);
    await axe(page);
    // Nothing went to the customer yet.
    await m.getByRole('link', { name: desktop ? 'Sent to customer' : 'Sent' }).click();
    await expect(m).toContainText('Nothing sent yet');

    await page.goto(`/app/tenders/${c.review}`);
    await expect(main(page).getByRole('list', { name: 'Progress' })).toContainText('2 of 3 from your rates');
    await expect(main(page)).toContainText('1 gap to close');
    if (!desktop) {
      await expect(main(page).getByRole('region', { name: 'Gaps' })).toContainText('No rate on file · 1');
      await expect(main(page).getByRole('region', { name: 'Gaps' })).toContainText('Shanghai → Khalifa Port');
      await noSideScroll(page);
      await axe(page);
      return;
    }
    const table = main(page).getByRole('table', { name: 'Lanes' });
    await expect(table.getByRole('row')).toHaveCount(4);
    await main(page).getByRole('link', { name: 'Gaps 1' }).click();
    // The header, the reason's group, the lane.
    await expect(table.getByRole('row')).toHaveCount(3);
    await expect(table).toContainText('No rate on file · 1 lane');
    await expect(table).toContainText('Shanghai → Khalifa Port');
    await expect(
      table.getByRole('button', { name: 'Price by hand of row 7, Shanghai to Khalifa Port' }),
    ).toBeVisible();
    await main(page).getByRole('link', { name: 'All 3' }).click();
    await table.getByRole('button', { name: 'Edit the price of row 5, Shanghai to Jebel Ali' }).click();
    await table.getByRole('textbox', { name: 'New price for row 5, Shanghai to Jebel Ali' }).fill('2250');
    await table.getByRole('button', { name: 'Save' }).click();
    await expect(table.getByRole('row').nth(1)).toContainText('USD 2,250');
    await main(page).getByRole('link', { name: 'Edited 1' }).click();
    await expect(table.getByRole('row')).toHaveCount(2);
    await axe(page);
  });

  test('the columns to confirm, with the suggestions, then pricing starts', async ({ page }) => {
    const c = await tenderCompany();
    await signedIn(page, c.owner, `/app/tenders/${c.mapping}`, password);
    const m = main(page);
    if (test.info().project.name === 'desktop') {
      await expect(
        m.getByRole('combobox', { name: 'Column Origin City of Sea Freight 2027 is' }),
      ).toHaveValue('origin');
      await expect(
        m.getByRole('combobox', { name: 'Column Your rate USD of Sea Freight 2027 is' }),
      ).toHaveValue('price');
      await expect(m).toContainText('Suggested · 97% sure');
      const headerRow = m.getByRole('combobox', { name: 'Header row of Sea Freight 2027' });
      await expect(headerRow).toHaveValue('3');
      // Another header row redraws the grid from that row; back to the right one before pricing.
      await headerRow.selectOption('0');
      await expect(m.getByRole('columnheader').first()).toContainText('Al Fajr Building Materials');
      await headerRow.selectOption('3');
      await noSideScroll(page);
      await axe(page);
      await m.getByRole('button', { name: 'Price the lanes' }).click();
    } else {
      await expect(m).toContainText('origin Origin City, destination Destination, prices in Your rate USD');
      await noSideScroll(page);
      await axe(page);
      await m.getByRole('button', { name: 'Price with these columns' }).click();
    }
    await expect(main(page).getByRole('heading', { name: 'Pricing the lanes' })).toBeVisible();
  });

  test('uploading a tender file starts reading it', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one upload is enough');
    const c = await tenderCompany();
    await signedIn(page, c.owner, '/app/tenders', password);
    await main(page).getByRole('button', { name: 'Upload tender' }).click();
    const dialog = page.getByRole('dialog', { name: 'Upload a tender' });
    await dialog
      .locator('input[type=file]')
      .setInputFiles(
        decodeURIComponent(
          new URL(
            '../../../packages/fixtures/committed/tenders/Al Fajr Building Materials - Sea Freight Tender 2027.xlsx',
            import.meta.url,
          ).pathname,
        ),
      );
    await dialog
      .getByRole('combobox', { name: 'Customer' })
      .selectOption({ label: 'Al Fajr Building Materials' });
    await dialog.getByRole('button', { name: 'Read the file' }).click();
    await expect(page).toHaveURL(/\/app\/tenders\/[0-9a-f-]{36}$/);
    await expect(main(page).getByRole('heading', { name: 'Reading the file' })).toBeVisible();
  });
});

/** A Full-package company with two procedures, one answered question with its source and one unanswered. */
async function knowledgeCompany() {
  const db = testDb();
  try {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Logistics', package: 'full' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    // Someone who hasn't asked anything yet: the box offers suggestions.
    const newcomer = await createTestUser(db, t.id, {
      role: 'manager',
      email: uniqueEmail('newcomer'),
      password,
    });
    await raw
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'knowledge_officer', enabled: true, mode: 'normal' });
    const [sop] = await raw
      .insert(schema.knowledgeSources)
      .values({
        tenantId: t.id,
        title: 'Batha border crossing checklist',
        kind: 'sop',
        textContent: 'Allow one to two days at Batha.',
        status: 'ready',
        chunkCount: 1,
      })
      .returning({ id: schema.knowledgeSources.id });
    await raw.insert(schema.knowledgeSources).values({
      tenantId: t.id,
      title: 'Delivery order release at Jebel Ali',
      kind: 'sop',
      textContent: 'Release the DO after payment.',
      status: 'ready',
      chunkCount: 1,
    });
    const [chunk] = await raw
      .insert(schema.knowledgeChunks)
      .values({
        tenantId: t.id,
        sourceId: sop!.id,
        ordinal: 0,
        content: 'Batha: allow one to two days for clearance.',
      })
      .returning({ id: schema.knowledgeChunks.id });
    const now = Date.parse(E2E_NOW);
    await raw.insert(schema.knowledgeQuestions).values([
      {
        tenantId: t.id,
        userId: owner.id,
        question: 'How long does Batha take?',
        answer: 'Allow one to two days for Batha clearance.',
        grounded: true,
        citedChunkIds: [chunk!.id],
        createdAt: new Date(now - 3_600_000),
      },
      {
        tenantId: t.id,
        userId: owner.id,
        question: 'Do we offer rail to Almaty?',
        answer: "I couldn't find this in your company's documents.",
        grounded: false,
        createdAt: new Date(now - 1_800_000),
      },
    ]);
    return { owner: owner.email, newcomer: newcomer.email };
  } finally {
    await db.close();
  }
}

test.describe('Knowledge Officer (M11)', () => {
  test('suggested questions wrap inside the screen and fill the box', async ({ page }) => {
    const c = await knowledgeCompany();
    await signedIn(page, c.newcomer, '/app/ask', password);
    const m = main(page);
    const suggestion = m.getByRole('button', {
      name: 'What is our procedure for delivery order release at Jebel Ali?',
    });
    await expect(suggestion).toBeVisible();
    const width = page.viewportSize()!.width;
    for (const button of await m.getByRole('button', { name: /^What / }).all()) {
      const box = (await button.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await suggestion.click();
    await expect(m.getByRole('textbox', { name: 'Your question' })).toHaveValue(
      'What is our procedure for delivery order release at Jebel Ali?',
    );
    await noSideScroll(page);
  });

  test('the conversation with numbered sources, thumbs, and the questions not answered', async ({
    page,
  }, info) => {
    const c = await knowledgeCompany();
    await signedIn(page, c.owner, '/app/ask?q=Does%20Oasis%20need%20a%20CO%3F', password);
    const m = main(page);
    const answers = m.getByRole('article');
    await expect(answers).toHaveCount(2);
    await expect(answers.first()).toContainText('Allow one to two days for Batha clearance.');
    await expect(answers.nth(1)).toContainText('Not in your documents');
    await expect(m.getByRole('textbox', { name: 'Your question' })).toHaveValue('Does Oasis need a CO?');
    await answers.first().getByRole('button', { name: 'Source 1: Batha border crossing checklist' }).click();
    await expect(page.getByRole('dialog', { name: 'Batha border crossing checklist' })).toContainText(
      'allow one to two days for clearance',
    );
    await page.keyboard.press('Escape');
    await answers.first().getByRole('button', { name: 'Yes, it helped' }).click();
    await expect(answers.first().getByRole('button', { name: 'Yes, it helped' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(m.getByRole('region', { name: "Couldn't answer" })).toContainText(
      'Do we offer rail to Almaty?',
    );
    // Recent questions lead back to their answer; the sources say what kind each is.
    await expect(
      m.getByRole('region', { name: 'Recent questions' }).getByRole('link').first(),
    ).toHaveAttribute('href', /^#q-/);
    await expect(m.getByRole('region', { name: 'Sources' })).toContainText('Batha border crossing checklist');
    if (info.project.name === 'desktop') {
      // "New question" brings the cursor to the box (the phone's box is right under the conversation).
      await m.getByRole('button', { name: 'New question' }).click();
      await expect(m.getByRole('textbox', { name: 'Your question' })).toBeFocused();
    }
    await noSideScroll(page);
    await axe(page);
  });

  test('Settings › Knowledge lists the sources and adds one', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'settings are edited on a computer');
    const c = await knowledgeCompany();
    await signedIn(page, c.owner, '/app/settings/knowledge', password);
    const m = main(page);
    const table = m.getByRole('table', { name: 'Knowledge sources' });
    await expect(table.getByRole('row')).toHaveCount(3);
    await m.getByRole('textbox', { name: 'Title' }).fill('Reefer pre-trip inspection');
    await m.getByRole('textbox', { name: 'Text' }).fill('# Reefer PTI\nCheck the set point before loading.');
    await m.getByRole('button', { name: 'Add source' }).click();
    await expect(m.getByRole('status')).toContainText('The Knowledge Officer is reading it');
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(table.getByRole('row').filter({ hasText: 'Reefer pre-trip inspection' })).toContainText(
      'Reading',
    );
    await axe(page);
  });

  test('a source opens on its own page with the parts the Knowledge Officer reads', async ({ page }) => {
    const c = await knowledgeCompany();
    await signedIn(page, c.owner, '/app/settings/knowledge', password);
    const m = main(page);
    await m.getByRole('link', { name: 'Batha border crossing checklist' }).click();
    await expect(page).toHaveURL(/\/app\/settings\/knowledge\/[0-9a-f-]{36}$/);
    // The page is in the Settings frame: its h1 is "Settings", the source's title heads its first section.
    await expect(m.getByRole('heading', { level: 2, name: 'Batha border crossing checklist' })).toBeVisible();
    const about = m.getByRole('region', { name: 'Batha border crossing checklist' });
    await expect(about).toContainText('Procedure');
    await expect(about).toContainText('Typed text');
    await expect(about).toContainText('Ready');
    const parts = m.getByRole('region', { name: 'What the Knowledge Officer reads' });
    await expect(parts.getByRole('listitem', { name: 'Part 1' })).toContainText(
      'Batha: allow one to two days for clearance.',
    );
    await noSideScroll(page);
    await axe(page);
    // Back to the list: the eyebrow on a computer, the back button on a phone.
    await page
      .getByRole('link', { name: 'Knowledge', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/app\/settings\/knowledge$/);
  });

  test('a source with no parts yet shows its text; removing it goes back to the list', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'settings are edited on a computer');
    const c = await knowledgeCompany();
    await signedIn(page, c.owner, '/app/settings/knowledge', password);
    const m = main(page);
    await m.getByRole('link', { name: 'Delivery order release at Jebel Ali' }).click();
    await expect(m.getByRole('article', { name: 'Text as added' })).toContainText(
      'Release the DO after payment.',
    );
    await m.getByRole('button', { name: 'Remove: Delivery order release at Jebel Ali' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page).toHaveURL(/\/app\/settings\/knowledge$/);
    await expect(m.getByRole('table', { name: 'Knowledge sources' }).getByRole('row')).toHaveCount(2);
  });

  test('an unknown source is not found', async ({ page }) => {
    const c = await knowledgeCompany();
    await signedIn(page, c.owner, '/app/settings/knowledge/00000000-0000-4000-8000-000000000000', password);
    await expect(page.getByRole('heading', { name: "This page doesn't exist" })).toBeVisible();
  });
});

test.describe('Full package switch (M11)', () => {
  test('the operator shows the Full package and goes back to Growth', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the operator console is a desktop tool');
    const db = testDb();
    let tenantId: string;
    let ownerEmail: string;
    try {
      const t = await createTestTenant(db, { name: 'Demo Copy Forwarding', isDemo: true });
      tenantId = t.id;
      ownerEmail = (await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password }))
        .email;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.operator, `/ops/demo?tenant=${tenantId}`);
    const m = main(page);
    const controls = m.getByRole('region', { name: 'Controls' });
    const pkg = controls.getByRole('group', { name: 'Package' });
    // The four Full crew members are hired by the switch and let go by "Growth" (09 §3.6).
    const hired = async () => {
      const check = testDb();
      try {
        const rows = await rawDb(check)
          .select({ role: schema.tenantCrew.roleKey })
          .from(schema.tenantCrew)
          .where(and(eq(schema.tenantCrew.tenantId, tenantId), eq(schema.tenantCrew.enabled, true)));
        return rows.map((r) => r.role).sort();
      } finally {
        await check.close();
      }
    };
    const growth = await hired();
    await expect(pkg.getByRole('button', { name: 'Growth' })).toHaveAttribute('aria-pressed', 'true');
    await pkg.getByRole('button', { name: 'Full' }).click();
    await expect(controls.getByRole('status')).toContainText('Full package on');
    await expect(pkg.getByRole('button', { name: 'Full' })).toHaveAttribute('aria-pressed', 'true');
    expect((await hired()).filter((r) => !growth.includes(r))).toEqual([
      'cost_controller',
      'credit_controller',
      'knowledge_officer',
      'tender_analyst',
    ]);
    await axe(page);

    // The company's own people now see the Full crew's screens in the bar.
    const owner = await page.context().browser()!.newPage();
    await signedIn(owner, ownerEmail, '/app', password);
    const nav = owner.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Tenders' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Ask' })).toBeVisible();
    await owner.close();

    await pkg.getByRole('button', { name: 'Growth' }).click();
    await expect(controls.getByRole('status')).toContainText('Back to Growth');
    await expect(pkg.getByRole('button', { name: 'Growth' })).toHaveAttribute('aria-pressed', 'true');
    expect(await hired()).toEqual(growth);
  });
});
