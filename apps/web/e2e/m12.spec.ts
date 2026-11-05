import AxeBuilder from '@axe-core/playwright';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { expect, test, type Page } from '@playwright/test';
import { and, desc, eq } from 'drizzle-orm';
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
    const row = (title: string) => m.getByRole('row').filter({ hasText: title });

    if (info.project.name === 'desktop') {
      await expect(m.getByRole('heading', { level: 1, name: 'Crew' })).toBeVisible();
      await expect(m).toContainText('Growth package');
      await expect(m).toContainText('Supervised by Nawfel · quality review on Thursdays');
      await expect(m).toContainText('9 crew members assist your teams.');
      await expect(row('Operations Coordinator')).toContainText('312emails linked');
      await expect(row('Operations Coordinator')).toContainText('99.1%');
      await expect(row('Documentation Officer')).toContainText('186documents checked');
      await expect(row('Shipment Controller')).toContainText('9chases drafted');
      await expect(row('Shipment Controller')).toContainText('31documents recovered, 7 days');
      await expect(row('Accounts Payable Officer')).toContainText('AED 18,640');
      await expect(row('Chief of Staff')).toContainText('07:30morning brief sent');
      await expect(row('Chief of Staff')).toContainText('Mondays');
      await expect(row('Chief of Staff')).toContainText('Scheduled');
      const pricing = row('Pricing Officer');
      await expect(pricing).toContainText('23quotes drafted');
      await expect(pricing).toContainText('84%');
      await expect(pricing.getByRole('link', { name: '1 learned rule to confirm' })).toHaveAttribute(
        'href',
        '/app/crew/pricing_officer?tab=learned',
      );
      await expect(pricing.getByRole('link', { name: 'Pricing Officer' })).toHaveAttribute(
        'href',
        '/app/crew/pricing_officer',
      );
      await expect(row('Procurement Officer')).toContainText('6open requests to 19 partners');
      await expect(row('Procurement Officer')).toContainText('2 h 40 min');
      await expect(row('Sales Coordinator')).toContainText('17 quotes');
      await expect(row('Customer Service Officer')).toContainText('38chats');
      await expect(m.getByRole('row').filter({ hasText: 'Not hired' })).toHaveCount(4);
      await expect(m.getByRole('rowheader', { name: /Finance and more/ })).toContainText(
        'Not in your package yet',
      );
      await expect(row('Cost Controller')).toContainText(
        'Already spotted AED 600 this week in your invoices',
      );
      await expect(row('Cost Controller').getByRole('link')).toHaveCount(0);
      await expect(m.getByRole('link', { name: 'Talk to your operator' })).toHaveAttribute(
        'href',
        /^https:\/\/wa\.me\/\d+\?text=/,
      );
      await expect(m.getByRole('row').filter({ hasText: /Working$/ })).toHaveCount(8);
    } else {
      await expect(m).toContainText('9 crew members · 8 working today');
      await expect(m.getByRole('list', { name: 'Operations crew' })).toContainText('312 emails linked today');
      const sales = m.getByRole('list', { name: 'Sales crew' });
      await expect(sales).toContainText('6 open requests to 19 partners');
      await expect(sales.getByRole('listitem').filter({ hasText: 'Pricing Officer' })).toContainText(
        '23 quotes drafted · 1 rule to confirm',
      );
      const full = m.getByRole('region', { name: 'Finance and more' });
      await expect(full).toContainText(
        'Cost Controller, Credit Controller, Tender Analyst, Knowledge Officer',
      );
      await expect(full).toContainText('Cost Controller already spotted AED 600 this week');
      await expect(page.getByRole('link', { name: 'More' })).toBeVisible();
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
    await expect(m).toContainText('A person approves every quote');
    await expect(m).toContainText('352');
    await expect(m).toContainText('84%');
    await expect(m).toContainText('41 s');
    await expect(m.getByRole('region', { name: 'Learned rule to confirm' })).toContainText(
      'Put the cheapest option first for Al Majid Trading',
    );
    await expect(m.getByRole('link', { name: 'Air rates, October v3' })).toBeVisible();
    await expect(m).toContainText('Today: 23 quotes drafted');
    await expect(m).toContainText('Expires in 6 days · 88 routes');
    await expect(m).toContainText('No expiry · 36 routes');
    await expect(
      m.getByRole('group', { name: 'Pricing Officer mode' }).getByRole('button', { name: 'Active' }),
    ).toHaveAttribute('aria-pressed', 'true');
    if (info.project.name === 'desktop') {
      await expect(m).toContainText('of 386 requests');
      await expect(m).toContainText('8 hazardous · 6 oversize · 20 no rate');
      await expect(m).toContainText("Write 'all-in' next to every price");
      await expect(m).toContainText('Rule since 6 Oct · confirmed by Reema');
      await expect(m.getByRole('link', { name: /What it learned/ })).toContainText('4');
      await expect(m.getByRole('link', { name: 'Pricing rules' })).toHaveAttribute(
        'href',
        '/app/settings/pricing',
      );
      await expect(
        m.getByRole('region', { name: 'Recent activity' }).getByRole('listitem').first(),
      ).toBeVisible();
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
    await expect(m.getByRole('region', { name: 'Learned rule to confirm' })).toContainText(
      'Put the cheapest option first for Oasis Foods',
    );
    await m.getByRole('button', { name: 'Make it a rule' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'It is a rule now' })).toBeVisible();
    await page.reload();
    await expect(m).toContainText('confirmed by');
    await expect(m).toContainText('Applied by code: cheapest option first');
    await m.getByRole('button', { name: /^Turn off/ }).click();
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
  test('every section is listed on a phone; a desktop opens Profile', async ({ page }, info) => {
    await signedIn(page, DEMO.khalid, '/app/settings');
    if (info.project.name === 'desktop') {
      // The section list sits beside every page on a desktop, so Settings opens its first section (UI14).
      await page.waitForURL('**/app/settings/profile');
      await expect(page.getByRole('heading', { level: 1, name: 'Your profile' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible();
      return;
    }
    // design/screens/PhoneSettings: the profile, Appearance, then the sections by group with their values.
    const m = main(page);
    await expect(m.getByRole('link', { name: /^Your profile/ })).toBeVisible();
    await expect(m.getByRole('radiogroup', { name: 'Appearance' })).toBeVisible();
    const company = m.getByRole('navigation', { name: 'Company' });
    await expect(company.getByRole('link', { name: /^Connections/ })).toContainText('connected');
    await expect(company.getByRole('link', { name: /^Onboarding/ })).toBeVisible();
    const pricing = m.getByRole('navigation', { name: 'Pricing and approvals' });
    await expect(pricing.getByRole('link', { name: /^Pricing rules/ })).toContainText('14% default margin');
    await expect(pricing.getByRole('link', { name: /^Approval limits/ })).toBeVisible();
    for (const name of ['Documents', 'Crew', 'Data and security', 'Audit log'])
      await expect(m.getByRole('link', { name: new RegExp(`^${name}`) }).first()).toBeVisible();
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
    await expect(m).toContainText('Set by your operator');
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
    await expect(m).not.toContainText('Your data is stored in the UAE.');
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
    // Filtered to settings changes, then exported (02 §2.13).
    await m.getByRole('combobox', { name: 'Action' }).selectOption('settings.updated');
    await m.getByRole('button', { name: 'Show' }).click();
    await expect(log).not.toContainText('ignored senders');
    const csv = page.waitForEvent('download');
    await m.getByRole('button', { name: 'Export CSV' }).click();
    expect((await csv).suggestedFilename()).toBe('marsa-audit-log.csv');

    await page.goto('/app/settings/data');
    const download = page.waitForEvent('download');
    await m.getByRole('button', { name: 'Export all data' }).click();
    expect((await download).suggestedFilename()).toMatch(/^marsa-export-\d{4}-\d{2}-\d{2}\.zip$/);
  });
});

/** Ctrl K once the shortcut listens (it is attached after hydration). */
async function openPalette(page: Page) {
  await page.locator('a.search-btn[data-shortcut-ready]:visible').waitFor();
  await page.keyboard.press('Control+k');
}

test.describe('Global search (M12)', () => {
  test('Ctrl K opens the palette; a shipment reference goes to its page', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the phone uses the search page (next test)');
    await signedIn(page, DEMO.faisal, '/app');
    await openPalette(page);
    const dialog = page.getByRole('dialog', { name: 'Search' });
    const box = dialog.getByRole('combobox');
    await box.fill('Al Majid');
    await expect(dialog.getByRole('group', { name: 'Companies' })).toContainText('Al Majid Trading');
    await box.fill('kcs 10342');
    const first = dialog.getByRole('option').first();
    await expect(first).toContainText('KCS-10342');
    // The best match is chosen as the list appears; the arrows move off it and back.
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('option', { name: /See all results for/ })).toBeVisible();
    await axe(page);
    await box.press('ArrowDown');
    await expect(first).toHaveAttribute('aria-selected', 'false');
    await box.press('ArrowUp');
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await box.press('Enter');
    await page.waitForURL('**/app/shipments/KCS-10342');
  });

  test('the palette jumps to screens and remembers what was opened', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the phone uses the search page');
    await signedIn(page, DEMO.faisal, '/app');
    await openPalette(page);
    const dialog = page.getByRole('dialog', { name: 'Search' });
    await expect(dialog.getByRole('group', { name: 'Go to' })).toContainText('Approvals');
    const box = dialog.getByRole('combobox');
    await box.fill('rate sheets');
    await expect(dialog.getByRole('group', { name: 'Go to' }).getByRole('option')).toHaveText([
      'Rate sheets',
    ]);
    await dialog.getByRole('option', { name: 'Rate sheets', exact: true }).click();
    await page.waitForURL('**/app/settings/rate-sheets');

    await openPalette(page);
    await dialog.getByRole('combobox').fill('KCS-10342');
    await expect(dialog.getByRole('group', { name: 'Shipments' })).toContainText('KCS-10342');
    await dialog.getByRole('combobox').press('Enter');
    await page.waitForURL('**/app/shipments/KCS-10342');
    await openPalette(page);
    await expect(dialog.getByRole('group', { name: 'Recently opened' })).toContainText('KCS-10342');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('hovering a row at the edge of the palette does not scroll the list', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the phone uses the search page');
    await signedIn(page, DEMO.faisal, '/app');
    await openPalette(page);
    const dialog = page.getByRole('dialog', { name: 'Search' });
    const list = dialog.getByRole('listbox', { name: 'Results' });
    await expect(dialog.getByRole('group', { name: 'Go to' })).toContainText('Approvals');
    const scrollTop = () => list.evaluate((el) => el.scrollTop);
    // The last row whose top shows but whose bottom is cut off by the list's edge.
    const edge = await list.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll('[role="option"]')];
      const i = rows.findIndex((r) => r.getBoundingClientRect().bottom > box.bottom);
      if (i < 0) return null;
      const r = rows[i]!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: (r.top + box.bottom) / 2 };
    });
    test.skip(edge === null, 'the list fits without scrolling');
    await page.mouse.move(edge!.x, edge!.y - 40);
    await page.mouse.move(edge!.x, edge!.y, { steps: 4 });
    await page.mouse.move(edge!.x + 20, edge!.y, { steps: 4 });
    expect(await scrollTop()).toBe(0);
    // The keyboard still brings the chosen row into view.
    for (let i = 0; i < 12; i++) await dialog.getByRole('combobox').press('ArrowDown');
    await expect.poll(scrollTop).toBeGreaterThan(0);
  });

  test('the search page groups results and works from the phone', async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    await signedIn(page, DEMO.faisal, '/app');
    await page.goto('/app/search?q=INV-20931');
    const m = main(page);
    const invoices = m.getByRole('region', { name: 'Supplier invoices' });
    await expect(invoices).toContainText('INV-20931');
    // Each record says where it stands, in its own list's words.
    await expect(invoices).toContainText(/Needs review|Passed every check|Posted|In the batch to post/);
    await page.goto('/app/search?q=KCS-10342');
    await expect(m.getByRole('region', { name: 'Shipments' }).getByRole('link').first()).toContainText(
      /Mismatch|missing|On track|Weight|Waiting|approval/i,
    );
    await page.goto('/app/search');
    // On the phone the field is the top bar (PhoneSearch), with Cancel back home.
    const form = page.getByRole('search', { name: 'Search records' }).filter({ visible: true });
    const field = form.getByRole('searchbox', { name: 'Search' });
    await expect(field).toBeFocused();
    if (phone) await expect(page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/app');
    await field.fill('Q-1194');
    await field.press('Enter');
    await expect(m.getByRole('region', { name: 'Quotes' })).toContainText('Q-1194');
    await expect(m.locator('mark').first()).toHaveText('Q-1194');
    await noSideScroll(page);
    await axe(page);
    // What was opened from the page comes back before the next search.
    await m.getByRole('region', { name: 'Quotes' }).getByRole('link').first().click();
    await page.waitForURL(/\/app\/quotes\/[^/]+$/);
    await page.goto('/app/search');
    await expect(m.getByRole('region', { name: phone ? 'Recent' : 'Recently opened' })).toContainText(
      'Q-1194',
    );
  });
});

/** A stand-in for Office.js (the real one runs only inside Outlook): the open email and the sign-in dialog. */
function fakeOffice(mid: string) {
  const isTop = window === window.top;
  const replies: string[] = [];
  (window as unknown as { __replies: string[] }).__replies = replies;
  (window as unknown as { Office: unknown }).Office = {
    EventType: { DialogMessageReceived: 'message', DialogEventReceived: 'event' },
    onReady: (cb?: (info: { host: string }) => void) => {
      cb?.({ host: 'Outlook' });
      return Promise.resolve({ host: 'Outlook' });
    },
    context: {
      mailbox: isTop
        ? {
            item: {
              internetMessageId: mid,
              displayReplyForm: (b: string | { htmlBody: string }) =>
                replies.push(typeof b === 'string' ? b : b.htmlBody),
            },
          }
        : undefined,
      ui: {
        // The real dialog is a popup; here a hidden frame of the same sign-in page.
        displayDialogAsync: (url: string, _o: unknown, cb: (r: unknown) => void) => {
          const frame = document.createElement('iframe');
          frame.style.display = 'none';
          frame.src = url;
          document.body.appendChild(frame);
          const handlers: Record<string, (arg: { message: string }) => void> = {};
          window.addEventListener('message', (e) => {
            const data = e.data as { addinToken?: string };
            if (data?.addinToken) handlers.message?.({ message: data.addinToken });
          });
          cb({
            status: 'succeeded',
            value: {
              addEventHandler: (t: string, h: (a: { message: string }) => void) => (handlers[t] = h),
              close: () => frame.remove(),
            },
          });
        },
        messageParent: (m: string) => window.parent.postMessage({ addinToken: m }, window.location.origin),
      },
    },
  };
}

async function openPane(page: Page, mid: string) {
  await page.route('https://appsforoffice.microsoft.com/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }),
  );
  await page.addInitScript(fakeOffice, mid);
  await page.setViewportSize({ width: 380, height: 900 });
  await page.goto('/addin/outlook');
}

/** A company of its own with Hassan's request, its quote and the waiting approval (the pane's actions). */
async function addinCompany() {
  const db = testDb();
  try {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Air Cargo' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await createTestUser(db, t.id, {
      role: 'manager',
      email: uniqueEmail('mgr'),
      password,
      name: 'Reem Saleh',
    });
    await raw
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' })
      .onConflictDoUpdate({
        target: [schema.tenantCrew.tenantId, schema.tenantCrew.roleKey],
        set: { enabled: true, mode: 'normal' },
      });
    const [conn] = await raw
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: schema.connections.id });
    const mid = `<addin-${Math.random().toString(36).slice(2)}@hassan.example>`;
    const received = new Date(Date.now() - 60_000);
    const [msg] = await raw
      .insert(schema.messages)
      .values({
        tenantId: t.id,
        connectionId: conn!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: `addin-${mid}`,
        internetMessageId: mid,
        subject: 'Air freight DXB to Frankfurt',
        fromAddress: 'hassan@customer.example',
        fromName: 'Hassan',
        classification: 'quote_request',
        status: 'processed',
        receivedAt: received,
      })
      .returning({ id: schema.messages.id });
    const [quote] = await raw
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: `Q-${Math.floor(Math.random() * 9000) + 1000}`,
        requestMessageId: msg!.id,
        mode: 'air',
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        status: 'pending_approval',
        chargeableWeightKg: 480,
        cargo: { pieces: 3, packageType: 'pallets', commodity: 'spare parts' },
        options: [
          {
            id: 'A',
            label: 'Option A · direct, 1 day',
            totalMinor: 669_200,
            marginMinor: 82_200,
            markupPercent: 14,
            currency: 'AED',
            recommended: true,
          },
        ],
      })
      .returning({ id: schema.quotes.id });
    const payload = {
      quoteId: quote!.id,
      recommendedOptionId: 'A',
      belowMarginFloor: false,
      message: {
        channel: 'email',
        fromMailboxId: null,
        to: [{ email: 'hassan@customer.example', name: 'Hassan', contactId: null }],
        cc: [],
        subject: 'Re: Air freight DXB to Frankfurt',
        body: 'Dear Hassan,\nOption A, direct, 1 day: AED 6,692 all-in.',
        language: 'en',
        inReplyToMessageId: null,
        attachments: [],
      },
    };
    await raw.insert(schema.approvals).values({
      tenantId: t.id,
      crewRoleKey: 'pricing_officer',
      kind: 'send_quote',
      title: 'Quote ready: Air DXB → FRA',
      payload,
      originalPayload: payload,
      subjectType: 'quote',
      subjectId: quote!.id,
      amountMinor: 669_200,
      currency: 'AED',
      idempotencyKey: `send_quote:${quote!.id}`,
      traceId: `MR-${Math.random().toString(36).slice(2, 10)}`,
      createdAt: new Date(received.getTime() + 41_000),
    });
    return { owner: owner.email, mid };
  } finally {
    await db.close();
  }
}

test.describe('Outlook add-in (M12)', () => {
  // Playwright reads the fixtures from the first argument's pattern, so it must be a pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'the pane is a 380 px Outlook panel; one width');
  });

  test("Q-1194 in the pane: the crew's draft as in the mockup", async ({ page }) => {
    const db = testDb();
    let mid = '';
    try {
      const [row] = await rawDb(db)
        .select({ mid: schema.messages.internetMessageId })
        .from(schema.messages)
        .innerJoin(schema.quotes, eq(schema.quotes.requestMessageId, schema.messages.id))
        .where(eq(schema.quotes.number, 'Q-1194'))
        .limit(1);
      mid = row!.mid!;
    } finally {
      await db.close();
    }
    await signedIn(page, DEMO.faisal, '/app');
    await openPane(page, mid);
    await expect(page.getByText('Quote request')).toBeVisible();
    await expect(page.getByText('Pricing Officer · drafted in 41 s')).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Air freight, Dubai → Frankfurt' }),
    ).toBeVisible();
    await expect(
      page.getByText(/^This email · .+ · \d\d:\d\d$|^This email · .+ · \w{3} \d{1,2} \w{3}$/),
    ).toBeVisible();
    await expect(page.getByText('Q-1194', { exact: true })).toBeVisible();
    await expect(page.getByText('AED 5,816', { exact: true })).toBeVisible();
    await expect(page.getByText('Recommended · Margin 714 · 14%')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit in Marsa' })).toHaveAttribute(
      'href',
      /^\/app\/approvals\//,
    );
    await expect(page.getByRole('button', { name: /Switch to (light|dark) mode/ })).toBeVisible();
    await expect(page.getByText('Thu 29 Oct')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve & send' })).toBeVisible();
    await noSideScroll(page);
    await axe(page);

    // Outlook on the web keeps no cookie in the pane's frame: the theme switch is remembered locally.
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.getByRole('button', { name: /Switch to (light|dark) mode/ }).click();
    await page.context().clearCookies({ name: 'marsa-theme' });
    await openPane(page, mid);
    await expect(page.getByText('Q-1194', { exact: true })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe(before === 'dark' ? 'light' : 'dark');
  });

  test('insert into reply, escalate, an unknown email and a signed-out pane', async ({ page }) => {
    const c = await addinCompany();
    await signedIn(page, c.owner, '/app', password);
    await openPane(page, c.mid.slice(1, -1));
    await expect(page.getByText('3 pallets')).toBeVisible();
    await page.getByRole('button', { name: 'Escalate' }).click();
    await page.getByRole('combobox', { name: 'Who decides' }).selectOption({ label: 'Reem Saleh' });
    await page.getByRole('textbox', { name: 'Note' }).fill('Customer asked for a call first');
    await page.getByRole('button', { name: 'Pass it on' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Passed to Reem Saleh.' })).toBeVisible();
    await page.getByRole('button', { name: 'Insert into reply' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'In your reply.' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __replies: string[] }).__replies)).toEqual([
      '<p>Dear Hassan,<br>Option A, direct, 1 day: AED 6,692 all-in.</p>',
    ]);
    await expect(page.getByText('This quote was already decided (copied).')).toBeVisible();

    // An email Marsa has not seen, in the same pane.
    await openPane(page, '<never-seen@x.example>');
    await expect(page.getByText('Marsa hasn’t processed this email yet')).toBeVisible();
    await page.getByRole('button', { name: 'Process now' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'reading your mailbox' })).toBeVisible();
  });

  test('the API refuses a missing or forged token', async ({ request }) => {
    expect((await request.get('/api/addin/message?id=x')).status()).toBe(401);
    expect(
      (
        await request.get('/api/addin/message?id=x', { headers: { authorization: 'Bearer abc.def' } })
      ).status(),
    ).toBe(401);
    expect((await request.get('/addin/manifest.xml')).headers()['content-type']).toContain('application/xml');
  });
});

test.describe('Landing page (M12)', () => {
  test('every anchor has its section, the CTAs open WhatsApp or email, and nothing overflows', async ({
    page,
  }, info) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Your freight desk’s daily work, prepared for your approval.',
      }),
    ).toBeVisible();
    // M17: rate procurement leads, then quotes, Disruption Watch and the checks; tools stay as they are.
    await expect(page.locator('#work h3')).toHaveText([
      'Rate procurement',
      'Quote drafting',
      'Disruption Watch',
      'Document and invoice checks',
    ]);
    await expect(page.getByText('Works alongside your tools. They stay as they are')).toBeVisible();
    // The tool names share one line at every width: on a phone none is left alone beside the label.
    const tops = await page
      .locator('.site-tools b')
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    await expect(page.locator('main')).not.toContainText(/CargoWise|Logi-Sys|hours, not weeks/);
    for (const id of ['work', 'crew', 'how', 'packages', 'security', 'visit'])
      await expect(page.locator(`#${id}`)).toHaveCount(1);
    await expect(page.locator('#about')).toHaveCount(0);
    await expect(page.getByText('Data stored in the UAE')).toBeVisible();
    await expect(page.locator('#security')).not.toContainText('Your data is stored in the UAE.');
    await expect(page.getByText('Hosted in the UAE')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Book a 20-minute visit on WhatsApp' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/971558077451\?text=/,
    );
    await expect(page.getByRole('link', { name: /^contact@/ })).toHaveAttribute('href', /^mailto:contact@/);
    if (info.project.name === 'mobile') {
      // The phone's menu opens and its links go to the sections.
      await page.locator('details.site-menu > summary').click();
      const menu = page.getByRole('navigation', { name: 'Menu' });
      await expect(menu.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
      await menu.getByRole('link', { name: 'Packages' }).click();
      await expect(page).toHaveURL(/#packages$/);
      await page.setViewportSize({ width: 360, height: 780 });
    } else {
      await expect(page.locator('header').getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/login',
      );
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Security' }).click();
      await expect(page).toHaveURL(/#security$/);
    }
    await noSideScroll(page);
    await axe(page);
  });
});

test.describe('Landing page: clips, theme, menu and widths (R6)', () => {
  test('the clip tabs switch the clip by click and with the arrow keys', async ({ page }) => {
    await page.goto('/');
    const tabs = page.getByRole('tablist', { name: 'Clips' });
    const clip = page.getByRole('tabpanel').locator('video');
    await expect(clip).toHaveAttribute('src', '/site/clip-quote-dark.mp4');
    await tabs.getByRole('tab', { name: /^Document checks/ }).click();
    await expect(tabs.getByRole('tab', { name: /^Document checks/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(clip).toHaveAttribute('src', '/site/clip-check-dark.mp4');
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: /^Supplier invoices/ })).toBeFocused();
    await expect(clip).toHaveAttribute('src', '/site/clip-invoice-dark.mp4');
    await page.keyboard.press('ArrowRight');
    await expect(clip).toHaveAttribute('src', '/site/clip-quote-dark.mp4');
    // One tab in the tab order.
    await expect(tabs.locator('[tabindex="0"]')).toHaveCount(1);
  });

  test('the clip plays on screen without a player, pauses on a click and follows the theme', async ({
    page,
  }) => {
    await page.goto('/');
    const panel = page.getByRole('tabpanel');
    const clip = panel.locator('video');
    await clip.scrollIntoViewIfNeeded();
    await expect(clip).not.toHaveAttribute('controls');
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
    await panel.getByRole('button', { name: 'Pause the clip' }).click();
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    // Paused by the visitor: scrolling away and back does not restart it.
    await page.evaluate(() => window.scrollTo(0, 0));
    await clip.scrollIntoViewIfNeeded();
    await expect(panel.getByRole('button', { name: 'Play the clip' })).toBeVisible();
    expect(await clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    await panel.getByRole('button', { name: 'Play the clip' }).click();
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
    await page.locator('header').getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(clip).toHaveAttribute('src', '/site/clip-quote-light.mp4');
    await expect(clip).toHaveAttribute('poster', '/site/clip-quote-light.webp');
  });

  test('with reduced motion the clip waits on its poster until clicked', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const panel = page.getByRole('tabpanel');
    const clip = panel.locator('video');
    await clip.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    expect(await clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    await panel.getByRole('button', { name: 'Play the clip' }).click();
    await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  });

  test('the landing opens dark and its switch turns it light, kept on the next visit', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.locator('header').getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.goto('/privacy');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('the phone menu closes on a tap outside it', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the menu is the phone header');
    await page.goto('/');
    const menu = page.locator('details.site-menu');
    await menu.locator('summary').click();
    await expect(page.getByRole('navigation', { name: 'Menu' })).toBeVisible();
    // The left gutter, below the header: the dropdown sits on the right.
    await page.mouse.click(8, 600);
    await expect(page.getByRole('navigation', { name: 'Menu' })).toBeHidden();
    await menu.locator('summary').click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('navigation', { name: 'Menu' })).toBeHidden();
    await expect(menu.locator('summary')).toBeFocused();
  });

  test('nothing overflows and the header keeps one row from 360 to 1280', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'widths are set here');
    for (const width of [360, 768, 900, 901, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ['/', '/terms']) {
        await page.goto(path);
        await noSideScroll(page);
        // The links stay on one line (below 901 px they are in the menu).
        const nav = page.locator('header.site-head').getByRole('navigation', { name: 'Main' });
        if (width > 900) expect((await nav.boundingBox())?.height, `${path} at ${width}`).toBeLessThan(30);
        else await expect(nav).toBeHidden();
      }
    }
  });
});

test.describe('Installable app (M12)', () => {
  test('the manifest, icons and service worker make Chrome report no installability errors', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one browser check');
    const manifest = await (await page.request.get('/manifest.webmanifest')).json();
    expect(manifest).toMatchObject({ name: 'Marsa', start_url: '/app', display: 'standalone' });
    for (const icon of manifest.icons as Array<{ src: string }>)
      expect((await page.request.get(icon.src)).headers()['content-type']).toBe('image/png');
    await signedIn(page, DEMO.faisal, '/app');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    const cdp = await page.context().newCDPSession(page);
    const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as {
      installabilityErrors: Array<{ errorId: string }>;
    };
    expect(installabilityErrors.map((e) => e.errorId)).toEqual([]);
    expect((await page.request.get('/offline.html')).status()).toBe(200);
  });
});

test.describe('Reports: customers left out of automatic reminders (M12)', () => {
  test('a key customer with overdue invoices is listed for a person to follow up', async ({ page }) => {
    const db = testDb();
    let owner = '';
    try {
      const raw = rawDb(db);
      const t = await createTestTenant(db, { name: 'Falaj Freight', package: 'full' });
      owner = (await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password }))
        .email;
      const [org] = await raw
        .insert(schema.organizations)
        .values({
          tenantId: t.id,
          name: 'Golden Sands Textiles',
          nameNormalized: 'golden sands textiles',
          kind: 'customer',
          roles: ['customer'],
          flags: { noAutoReminders: true },
        })
        .returning({ id: schema.organizations.id });
      await raw.insert(schema.customerInvoices).values({
        tenantId: t.id,
        customerId: org!.id,
        number: 'INV-77001',
        issueDate: '2026-09-01',
        dueDate: '2026-10-01',
        currency: 'AED',
        totalMinor: 1_250_000,
        balanceMinor: 1_250_000,
      });
      // The week's figures, as the demo's latest weekly report has them.
      const [demoReport] = await raw
        .select({
          metrics: schema.reports.metrics,
          start: schema.reports.periodStart,
          end: schema.reports.periodEnd,
        })
        .from(schema.reports)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.reports.tenantId))
        .where(and(eq(schema.tenants.isDemo, true), eq(schema.reports.periodKind, 'week')))
        .orderBy(desc(schema.reports.periodStart))
        .limit(1);
      await raw.insert(schema.reports).values({
        tenantId: t.id,
        periodKind: 'week',
        periodStart: demoReport!.start,
        periodEnd: demoReport!.end,
        metrics: demoReport!.metrics,
      });
    } finally {
      await db.close();
    }
    await signedIn(page, owner, '/app/reports', password);
    const m = main(page);
    await expect(m.getByRole('heading', { name: 'Not reminded automatically' })).toBeVisible();
    await expect(m).toContainText('Golden Sands Textiles');
    await expect(m).toContainText('AED 12,500 overdue on 1 invoice');
    await noSideScroll(page);
    await axe(page);
  });
});
