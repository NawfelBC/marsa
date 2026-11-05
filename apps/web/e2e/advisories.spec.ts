import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { signedIn, uniqueEmail } from './helpers';

// Disruption Watch on screen (M16, B264), in a company of its own: a Meridian advisory already read (an
// emergency surcharge per 20' and per 40', one without an amount), what it touches (a sent quote and a
// shipment on Meridian), the timeline, and a pasted advisory going to the Shipment Controller, at 1440 and
// 390 in both themes.

const main = (page: Page) => page.locator('main:visible');
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;
const password = 'advisory-password-123';

let ctx: { owner: string; advisoryId: string; tenantId: string };

test.beforeAll(async () => {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Watch Test Freight' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'shipment_controller', enabled: true, mode: 'normal' })
      .onConflictDoNothing();
    const org = async (name: string, kind: 'customer' | 'carrier') =>
      (
        await rawDb(db)
          .insert(schema.organizations)
          .values({ tenantId: t.id, name, nameNormalized: name.toLowerCase(), kind, roles: [kind] })
          .returning({ id: schema.organizations.id })
      )[0]!.id;
    const meridian = await org('Meridian Container Line', 'carrier');
    const customer = await org('Crescent Auto Parts', 'customer');
    await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-1185',
        status: 'sent',
        currency: 'AED',
        customerId: customer,
        mode: 'sea_fcl',
        direction: 'export',
        originCode: 'AEJEA',
        destinationCode: 'INNSA',
        validUntil: '2099-12-31',
        cargo: { containers: [{ type: '20GP', count: 2 }] },
        options: [
          {
            id: 'A',
            label: 'Option A',
            carrier: 'Meridian Container Line',
            totalMinor: 1_019_100,
            currency: 'AED',
          },
        ],
      });
    await rawDb(db)
      .insert(schema.shipments)
      .values({
        tenantId: t.id,
        ref: 'KCS-10231',
        mode: 'sea_fcl',
        direction: 'export',
        stage: 'booked',
        customerId: customer,
        carrierId: meridian,
        originCode: 'AEJEA',
        destinationCode: 'INNSA',
        etd: new Date('2099-01-10T10:00:00Z'),
        eta: new Date('2099-01-16T10:00:00Z'),
        containers: [{ number: 'MRDU1234565', type: '40HC' }],
      } as never);
    const item = (over: Record<string, unknown>) => ({
      change: 'surcharge',
      title: 'Emergency Operations Surcharge (EOS)',
      amountMinor: 15_000,
      currency: 'USD',
      basis: 'per_20',
      ports: ['AE'],
      cargo: [],
      effectiveDate: null,
      source: 'EOS: USD 150 per 20ft',
      ...over,
    });
    const [advisory] = await rawDb(db)
      .insert(schema.advisories)
      .values({
        tenantId: t.id,
        source: 'seed',
        status: 'read',
        carrierName: 'Meridian Container Line',
        carrierOrgId: meridian,
        title: 'Customer Advisory: Emergency Operations Surcharge, Arabian Gulf',
        advisoryDate: '2099-01-01',
        effectiveDate: '2099-01-05',
        items: [
          item({}),
          item({ amountMinor: 30_000, basis: 'per_40', source: 'USD 300 per 40ft container' }),
          item({
            title: 'Peak season surcharge',
            amountMinor: null,
            currency: null,
            basis: 'unknown',
            source: 'the amount will follow in a separate notice',
          }),
        ],
      })
      .returning({ id: schema.advisories.id });
    ctx = { owner: owner.email, advisoryId: advisory!.id, tenantId: t.id };
  } finally {
    await db.close();
  }
});

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    test(`an advisory and what it touches at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, ctx.owner, `/app/advisories/${ctx.advisoryId}`, password);
      const affected = main(page).getByRole('region', {
        name: '1 open quote, 1 shipment affected',
      });
      await expect(affected).toBeVisible();
      await expect(affected.getByText('Q-1185').filter({ visible: true }).first()).toBeVisible();
      await expect(affected.getByText('KCS-10231').filter({ visible: true }).first()).toBeVisible();
      // The quote's 2 × 20' at USD 150; the shipment's 40' at USD 300; the unpriced one is named, not priced.
      await expect(
        affected
          .getByText(/Emergency Operations Surcharge \(EOS\) USD 150 per 20'/)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      const changes = main(page).getByRole('region', { name: 'What it changes' });
      await expect(changes.getByText('Amount not stated').filter({ visible: true }).first()).toBeVisible();
      await expect(
        changes
          .getByText(/EOS: USD 150 per 20ft/)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      await expect(
        main(page)
          .getByRole('button', { name: 'Draft notices and revised quotes' })
          .filter({ visible: true }),
      ).toBeVisible();
      expect(await noSideScroll(page)).toBe(true);
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}m16-advisory-${width}.png`, fullPage: true });
    });

    test(`the advisories timeline at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, ctx.owner, '/app/advisories', password);
      await expect(
        main(page)
          .getByText('Customer Advisory: Emergency Operations Surcharge, Arabian Gulf', { exact: false })
          .first(),
      ).toBeVisible();
      await expect(
        main(page)
          .getByText(/1 open quote, 1 shipment affected/)
          .first(),
      ).toBeVisible();
      if (width === 1440) {
        // The title starts where the line under it does (no second page padding on a padded page).
        const left = async (l: Locator) => (await l.boundingBox())!.x;
        const title = main(page).getByRole('heading', { level: 1 });
        expect(await left(title)).toBeCloseTo(await left(main(page).locator('p.meta').first()), 0);
      }
      expect(await noSideScroll(page)).toBe(true);
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}m16-advisories-${width}.png`, fullPage: true });
    });
  }
}

test('a pasted advisory goes to the Shipment Controller to read', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one width is enough for a submit');
  await signedIn(page, ctx.owner, '/app/advisories', password);
  const form = main(page).locator('details', { hasText: 'Add a carrier advisory' });
  await form.locator('summary').click();
  await form
    .getByLabel('The advisory’s text')
    .fill(
      'Customer advisory: from 1 December a Low Sulphur Surcharge of USD 40 per TEU applies on all Gulf exports.',
    );
  await form.getByRole('button', { name: 'Read it' }).click();
  await expect(page).toHaveURL(/\/app\/advisories\/[0-9a-f-]{36}$/);
  await expect(main(page).getByText('The Shipment Controller is reading it.')).toBeVisible();
  await expect(main(page).getByText(/Pasted text/)).toBeVisible();
});

// A sent quote stays as the customer has it; its revision is a quote of its own. Each page points to the
// other, and the parent says what the revision costs and that it waits for approval (on another carrier,
// so the advisory above does not count it).
test('a sent quote points to its revision waiting for approval, and back', async ({ page }, testInfo) => {
  const db = testDb();
  let parentId = '';
  let childId = '';
  let approvalId = '';
  try {
    const option = (totalMinor: number) => ({
      id: 'A',
      label: 'Option A',
      carrier: 'Gulfstar Lines',
      totalMinor,
      currency: 'AED',
      recommended: true,
    });
    const quote = async (values: Record<string, unknown>) =>
      (
        await rawDb(db)
          .insert(schema.quotes)
          .values({ tenantId: ctx.tenantId, currency: 'AED', mode: 'sea_fcl', ...values } as never)
          .returning({ id: schema.quotes.id })
      )[0]!.id;
    const suffix = testInfo.project.name === 'desktop' ? '1' : '2';
    parentId = await quote({ number: `Q-30${suffix}0`, status: 'sent', options: [option(1_019_100)] });
    childId = await quote({
      number: `Q-30${suffix}1`,
      status: 'pending_approval',
      parentQuoteId: parentId,
      options: [option(1_074_188)],
    });
    approvalId = (
      await rawDb(db)
        .insert(schema.approvals)
        .values({
          tenantId: ctx.tenantId,
          crewRoleKey: 'pricing_officer',
          kind: 'send_quote',
          title: 'Revised quote',
          payload: {},
          originalPayload: {},
          evidence: {},
          subjectType: 'quote',
          subjectId: childId,
          idempotencyKey: randomUUID(),
          traceId: randomUUID(),
        })
        .returning({ id: schema.approvals.id })
    )[0]!.id;
  } finally {
    await db.close();
  }
  const suffix = testInfo.project.name === 'desktop' ? '1' : '2';
  await signedIn(page, ctx.owner, `/app/quotes/${parentId}`, password);
  const note = main(page).getByRole('status').filter({ hasText: 'Revised as' });
  await expect(note).toContainText(
    `Revised as Q-30${suffix}1: AED 10,741.88, AED 550.88 more, waiting for approval.`,
  );
  await expect(note.getByRole('link', { name: 'Review it' })).toHaveAttribute(
    'href',
    `/app/approvals/${approvalId}`,
  );
  await note.getByRole('link', { name: `Q-30${suffix}1` }).click();
  await expect(page).toHaveURL(new RegExp(`/app/quotes/${childId}$`));
  await expect(main(page).getByText(`Revises Q-30${suffix}0`)).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});
