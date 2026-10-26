import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M12: the Crew page and crew member pages on the demo company (09 §1.5 Crew), at 1440 and 390.
// Changes run in a company of their own; the demo is only read.

const main = (page: Page) => page.locator('main:visible');
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test.describe('Crew page (M12)', () => {
  test('nine crew members with their figures, four not hired, and the operator', async ({ page }, info) => {
    await signedIn(page, DEMO.faisal, '/app/crew');
    const m = main(page);
    await expect(m).toContainText('Nawfel · your Marsa operator');
    await expect(m).toContainText('Weekly quality review on Thursdays');

    if (info.project.name === 'desktop') {
      await expect(m).toContainText('Growth package · supervised by your Marsa operator');
      await expect(m).toContainText('Nine crew members assist your teams today.');
      const ops = m.getByRole('region', { name: 'Operations' });
      const card = (region: typeof ops, title: string) => region.getByRole('link').filter({ hasText: title });
      await expect(card(ops, 'Operations Coordinator')).toContainText('312 emails linked');
      await expect(card(ops, 'Operations Coordinator')).toContainText('99.1%');
      await expect(card(ops, 'Documentation Officer')).toContainText('186 documents');
      await expect(card(ops, 'Shipment Controller')).toContainText('9 chases drafted');
      await expect(card(ops, 'Shipment Controller')).toContainText('31');
      await expect(card(ops, 'Accounts Payable Officer')).toContainText('AED 18,640');
      await expect(card(ops, 'Chief of Staff')).toContainText('Sent 07:30');
      await expect(card(ops, 'Chief of Staff')).toContainText('Mondays');
      const sales = m.getByRole('region', { name: 'Sales' });
      const pricing = card(sales, 'Pricing Officer');
      await expect(pricing).toContainText('23 quotes drafted');
      await expect(pricing).toContainText('84%');
      await expect(pricing).toContainText('1 learned rule to confirm');
      await expect(pricing).toHaveClass(/m-glow/);
      await expect(card(sales, 'Procurement Officer')).toContainText('6 to 19 partners');
      await expect(card(sales, 'Procurement Officer')).toContainText('2 h 40 min');
      await expect(card(sales, 'Sales Coordinator')).toContainText('17 quotes');
      await expect(card(sales, 'Customer Service Officer')).toContainText('38');
      const full = m.getByRole('region', { name: 'Finance and extras' });
      await expect(full.getByText('Not hired')).toHaveCount(4);
      await expect(full).toContainText('Already spotted AED 600 this week through your invoices.');
      await expect(full.getByRole('link', { name: 'Talk to your operator' })).toHaveAttribute(
        'href',
        /^https:\/\/wa\.me\/\d+\?text=/,
      );
      await expect(m.getByText('Working', { exact: true })).toHaveCount(9);
    } else {
      await expect(m.getByLabel('Crew summary')).toContainText('9');
      await expect(m.getByRole('list', { name: 'Operations crew' })).toContainText(
        '312 emails linked today · 99.1% accuracy',
      );
      await expect(m.getByRole('list', { name: 'Sales crew' })).toContainText(
        '6 requests to 19 partners · median reply 2 h 40 min',
      );
      await expect(m.getByRole('group', { name: 'Finance and extras: not hired' })).toContainText(
        'Already spotted AED 600 this week',
      );
    }
    await noSideScroll(page);
    await axe(page);
  });
});

const password = 'crew-password-123';

/** A company of its own with a manager and a Pricing Officer rule waiting for confirmation. */
async function learningCompany() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Dhow Freight' });
    const manager = await createTestUser(db, t.id, {
      role: 'manager',
      email: uniqueEmail('manager'),
      password,
    });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { enabled: true, mode: 'normal' },
      });
    await rawDb(db).insert(schema.memoryItems).values({
      tenantId: t.id,
      crewRoleKey: 'pricing_officer',
      promptKey: 'quote.draft_reply',
      kind: 'rule',
      title: 'Put the cheapest option first for Oasis Foods',
      instruction: 'Put the cheapest option first for Oasis Foods',
      evidence: 'Your team reordered options on 3 of their last 4 quotes',
      active: false,
    });
    return { manager: manager.email };
  } finally {
    await db.close();
  }
}

test.describe('Crew member page (M12)', () => {
  test('the Pricing Officer: October figures, what it learned, rate sheets and margin rules', async ({
    page,
  }, info) => {
    await signedIn(page, DEMO.faisal, '/app/crew/pricing_officer');
    const m = main(page);
    await expect(m.getByRole('heading', { level: 1, name: 'Pricing Officer' })).toBeVisible();
    await expect(m).toContainText('Human approval on every quote');
    await expect(m).toContainText('352');
    await expect(m).toContainText('of 386 requests');
    await expect(m).toContainText('84%');
    await expect(m).toContainText('41 s');
    await expect(m).toContainText('8 hazardous · 6 oversize · 20 no rate');
    await expect(m).toContainText('1 to confirm');
    await expect(m).toContainText('Put the cheapest option first for Al Majid Trading');
    await expect(m).toContainText("Write 'all-in' next to every price");
    await expect(m).toContainText('Rule since 6 Oct · confirmed by Reema');
    await expect(m).toContainText('Air rates, October v3');
    await expect(m).toContainText('expires in 6 days · 88 routes');
    await expect(m).toContainText('no expiry · 36 routes');
    await expect(
      m.getByRole('group', { name: 'Pricing Officer mode' }).getByRole('button', { name: 'Active' }),
    ).toHaveAttribute('aria-pressed', 'true');
    if (info.project.name === 'desktop') {
      const margins = m.getByRole('region', { name: 'Margin rules' });
      await expect(margins).toContainText('14%');
      await expect(margins).toContainText('10%');
      await expect(margins).toContainText('7');
    }
    await noSideScroll(page);
    await axe(page);
  });

  test('rules it follows and the activity, filtered', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/crew/documentation_officer?tab=rules');
    const m = main(page);
    await expect(m).toContainText('Weight tolerance');
    await expect(m).toContainText('0.5% or 5 kg');
    await page.goto('/app/crew/documentation_officer?tab=activity');
    await expect(m.getByRole('navigation', { name: 'Filter activity' })).toBeVisible();
    await expect(m.getByRole('link', { name: /weight mismatch|mismatch/i }).first()).toBeVisible();
    await noSideScroll(page);
    await axe(page);
  });

  test('a manager makes a learned rule a rule, switches it off, and pauses the crew member', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one company per flow; the phone shows the same forms');
    const c = await learningCompany();
    await signedIn(page, c.manager, '/app/crew/pricing_officer?tab=learned', password);
    const m = main(page);
    await expect(m).toContainText('1 to confirm');
    await m.getByRole('button', { name: 'Make it a rule' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'It is a rule now' })).toBeVisible();
    await page.reload();
    await expect(m).toContainText('confirmed by');
    await expect(m).toContainText('Applied by code: cheapest option first');
    await m.getByRole('button', { name: /^Switch off/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'The rule is off.' })).toBeVisible();
    await expect(m).toContainText('Switched off · rule since');

    // Mode (D9): down to Drafts only with a confirmation; Active needs the operator.
    const modes = m.getByRole('group', { name: 'Pricing Officer mode' });
    await modes.getByRole('button', { name: 'Drafts only' }).click();
    const dialog = page.getByRole('dialog', { name: 'Set the Pricing Officer to Drafts only?' });
    await dialog.getByRole('button', { name: 'Set to Drafts only' }).click();
    await expect(m.getByRole('status').filter({ hasText: 'Pricing Officer: Drafts only.' })).toBeVisible();
    await page.reload();
    await expect(modes.getByRole('button', { name: 'Drafts only' })).toHaveAttribute('aria-pressed', 'true');
    // Active stays focusable to explain why it cannot be chosen.
    await modes.getByRole('button', { name: 'Active' }).focus();
    await page.keyboard.press('Enter');
    await expect(m.getByRole('status').filter({ hasText: 'Ask your operator to activate.' })).toBeVisible();
    await axe(page);
  });
});

/** A fresh company of its own with an owner (settings changes never touch the demo). */
async function ownCompany() {
  const db = testDb();
  try {
    const t = await createTestTenant(db, { name: 'Sambuk Logistics' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' })
      .onConflictDoNothing();
    return { owner: owner.email };
  } finally {
    await db.close();
  }
}

test.describe('Settings (M12)', () => {
  test('every section is listed, on a phone too', async ({ page }) => {
    await signedIn(page, DEMO.khalid, '/app/settings');
    const nav = main(page).getByRole('navigation', { name: 'Settings sections' });
    for (const name of ['Setup', 'Approvals', 'Documents', 'Crew', 'Data and security'])
      await expect(nav.getByRole('link', { name: new RegExp(`^${name}`) }).first()).toBeVisible();
    await noSideScroll(page);
    await axe(page);
  });

  test('the demo company: approvals, invoices, documents, crew, data and setup read as in 02 §2.11', async ({
    page,
  }) => {
    await signedIn(page, DEMO.khalid, '/app/settings/approvals');
    const m = main(page);
    await expect(m).toContainText('Every quote to a customer');
    await expect(m).toContainText('Available after your go-live review with your operator');
    await expect(m.getByRole('group', { name: 'Approval limits per role' })).toContainText(
      'Quotes to customers',
    );
    await noSideScroll(page);
    await axe(page);
    await page.goto('/app/settings/invoices');
    await expect(m).toContainText('Require supplier tax number (TRN) on UAE invoices');
    await expect(m).toContainText('set by your operator');
    await axe(page);
    await page.goto('/app/settings/documents');
    await expect(m.getByRole('table', { name: 'Documents each kind of shipment needs' })).toContainText(
      'Commercial invoice',
    );
    await axe(page);
    await page.goto('/app/settings/crew');
    await expect(m.getByRole('table', { name: 'Crew members and their modes' }).getByRole('row')).toHaveCount(
      14,
    );
    await axe(page);
    await page.goto('/app/settings/data');
    await expect(m).toContainText('Your data is stored in the UAE.');
    await expect(m).toContainText('Every action is logged.');
    await axe(page);
    await page.goto('/app/settings/setup');
    await expect(m.getByRole('list', { name: 'Onboarding steps' })).toContainText(
      'Not needed for the demo company',
    );
    await noSideScroll(page);
    await axe(page);
  });

  test('an owner changes approval limits and the ignored senders, sees it in the audit log, and exports', async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== 'desktop',
      'one company per flow; settings forms are shared by both widths',
    );
    const c = await ownCompany();
    await signedIn(page, c.owner, '/app/settings/approvals', password);
    const m = main(page);
    const quotesStaff = m.getByRole('textbox', { name: 'Quotes to customers: staff up to' });
    await quotesStaff.fill('lots');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('alert').filter({ hasText: 'Some values need a look.' })).toBeVisible();
    await expect(m.getByRole('alert').filter({ hasText: 'Enter a number' })).toBeVisible();
    await expect(quotesStaff).toHaveValue('lots');
    await quotesStaff.fill('40000');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('status')).toContainText('Saved.');

    await page.goto('/app/settings/crew');
    await m
      .getByRole('textbox', { name: 'Senders it ignores' })
      .fill('@noreply.example.com\nnewsletter@carrier.example');
    await m.getByRole('button', { name: 'Save changes' }).click();
    await expect(m.getByRole('status')).toContainText('Saved.');

    await page.goto('/app/settings/setup');
    await expect(m.getByRole('list', { name: 'Onboarding steps' })).toContainText('Connect a mailbox');

    await page.goto('/app/settings/audit');
    const log = m.getByRole('table', { name: 'Audit log entries' });
    await expect(log).toContainText('Changed approvals.limits.send_quote.staffMaxMinor');
    await expect(log).toContainText("changed the Operations Coordinator's ignored senders (2)");
    await axe(page);

    await page.goto('/app/settings/data');
    const download = page.waitForEvent('download');
    await m.getByRole('button', { name: 'Export all data' }).click();
    expect((await download).suggestedFilename()).toMatch(/^marsa-export-\d{4}-\d{2}-\d{2}\.zip$/);
  });
});

test.describe('Global search (M12)', () => {
  test('Ctrl K opens the palette; a shipment reference goes to its page', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the phone uses the search page (next test)');
    await signedIn(page, DEMO.faisal, '/app');
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Search' });
    const box = dialog.getByRole('combobox');
    await box.fill('Al Majid');
    await expect(dialog.getByRole('group', { name: 'Companies' })).toContainText('Al Majid Trading');
    await box.fill('kcs 10342');
    await expect(dialog.getByRole('option').first()).toContainText('KCS-10342');
    await axe(page);
    await box.press('ArrowDown');
    await expect(dialog.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    await box.press('Enter');
    await page.waitForURL('**/app/shipments/KCS-10342');
  });

  test('the search page groups results and works from the phone', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app');
    await page.goto('/app/search?q=INV-20931');
    const m = main(page);
    await expect(m.getByRole('region', { name: 'Supplier invoices' })).toContainText('INV-20931');
    await page.goto('/app/search');
    const field = m.getByRole('searchbox', { name: 'Search' });
    await field.fill('Q-1194');
    await field.press('Enter');
    await expect(m.getByRole('region', { name: 'Quotes' })).toContainText('Q-1194');
    await noSideScroll(page);
    await axe(page);
  });
});
