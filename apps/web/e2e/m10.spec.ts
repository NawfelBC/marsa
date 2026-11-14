import AxeBuilder from '@axe-core/playwright';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { rawDb, schema } from '@marsa/db/admin';
import { expect, test, type Page } from '@playwright/test';
import { E2E_NOW } from './env';
import { DEMO, signedIn, uniqueEmail } from './helpers';

// M10: customers gone quiet and their check-ins, the suggested outcome on a quote, the customers
// screens, the Approvals "WhatsApp replies" filter and the simulator's customer contacts, at 1440 and
// 390. Changes run in a company of their own; the demo is only read.

const main = (page: Page) => page.locator('main:visible');
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const password = 'sales-password-123';
const DAY = 86_400_000;

/** A company with three quiet customers (one without an email), a quote read as won and a WhatsApp draft. */
async function salesCompany() {
  return withDb(async (db) => {
    const raw = rawDb(db);
    const t = await createTestTenant(db, { name: 'Dhow Logistics' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const now = Date.parse(E2E_NOW);
    const orgs = await raw
      .insert(schema.organizations)
      .values(
        ['Marina Tiles Trading', 'Seasonal Dates Co', 'No Email Traders'].map((name) => ({
          tenantId: t.id,
          name,
          nameNormalized: name.toLowerCase(),
          kind: 'customer' as const,
          roles: ['customer' as const],
          paymentTermsDays: 30,
        })),
      )
      .returning({ id: schema.organizations.id });
    await raw.insert(schema.contacts).values([
      {
        tenantId: t.id,
        organizationId: orgs[0]!.id,
        name: 'Rami Aziz',
        email: 'rami@marina.example',
        isPrimary: true,
      },
      {
        tenantId: t.id,
        organizationId: orgs[1]!.id,
        name: 'Huda Saleh',
        email: 'huda@dates.example',
        isPrimary: true,
      },
    ]);
    const [connection] = await raw
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Demo mailbox' })
      .returning({ id: schema.connections.id });
    await raw.insert(schema.mailboxes).values({
      tenantId: t.id,
      connectionId: connection!.id,
      address: 'quotes@dhow.example',
      purpose: 'quotes',
    });
    const checkin = (i: number, to: string | null, perMonth: number) => ({
      tenantId: t.id,
      organizationId: orgs[i]!.id,
      perMonth,
      usually: `${perMonth} containers / month`,
      usualLane: 'Shanghai → Jebel Ali',
      lastShipmentAt: new Date(now - (40 + i) * DAY),
      daysSinceLast: 40 + i,
      lostVolume: (perMonth >= 4 ? 'high' : 'medium') as 'high' | 'medium',
      draft: {
        subject: 'Checking in',
        body: `Dear team, it has been a while (${i}).`,
        language: 'en' as const,
        to,
      },
      createdAt: new Date(now - DAY),
    });
    await raw
      .insert(schema.checkinSuggestions)
      .values([
        checkin(0, 'rami@marina.example', 5),
        checkin(1, 'huda@dates.example', 2),
        checkin(2, null, 2),
      ]);
    const [quote] = await raw
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-3001',
        customerId: orgs[0]!.id,
        mode: 'air',
        direction: 'export',
        originCode: 'AEDXB',
        originName: 'Dubai',
        destinationCode: 'GBLHR',
        destinationName: 'London',
        options: [
          { id: 'A', label: 'Option A · direct', totalMinor: 410_000, currency: 'AED' },
          { id: 'B', label: 'Option B · via Doha', totalMinor: 370_000, currency: 'AED' },
        ],
        status: 'sent',
        sentAt: new Date(now - 2 * DAY),
        requestReceivedAt: new Date(now - 2 * DAY - 600_000),
        sourceChannel: 'email',
        suggestedOutcome: {
          outcome: 'won',
          optionIndex: 1,
          reason: null,
          quote: 'Fine, we take the one via Doha',
          messageId: crypto.randomUUID(),
          at: new Date(now - DAY).toISOString(),
        },
      })
      .returning({ id: schema.quotes.id });
    const reply = {
      message: {
        channel: 'whatsapp',
        to: '+971501234567',
        contactId: null,
        body: 'Good morning Rami, your shipment is in transit.',
        language: 'en',
        attachments: [],
      },
    };
    await raw.insert(schema.approvals).values({
      tenantId: t.id,
      crewRoleKey: 'customer_service_officer',
      kind: 'send_whatsapp',
      title: 'WhatsApp reply to Rami Aziz',
      summary: 'Where is my shipment?',
      priority: 'high',
      status: 'pending',
      payload: reply,
      originalPayload: reply,
      requiredRole: 'staff',
      assignedDepartment: 'sales',
      idempotencyKey: `e2e:${crypto.randomUUID()}`,
      traceId: crypto.randomUUID(),
    });
    return { owner: owner.email, quote: quote!.id, marina: orgs[0]!.id };
  });
}

test.describe('Customers gone quiet (M10)', () => {
  test('the Quotes side panel and the check-ins page, as designed', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/quotes');
    const m = main(page);
    const quiet = m.getByRole('region', { name: 'Customers gone quiet' });
    await expect(quiet.getByRole('link', { name: 'All 3 check-ins' })).toHaveText('3');
    await expect(quiet).toContainText('Al Fajr Building Materials');
    await expect(quiet).toContainText('Usually 6 containers / month · last shipment 58 days ago');
    await expect(quiet).toContainText('Check-in ready');
    await expect(quiet).toContainText('Oasis Medical Supplies');
    await expect(quiet).toContainText('Usually 4 air shipments / month · last shipment 41 days ago');
    await expect(quiet).toContainText('Pearl Home Furnishings');
    await expect(quiet).toContainText('2 containers / month · last shipment 37 days ago');
    await axe(page);

    await quiet.getByRole('link', { name: 'Review check-in' }).first().click();
    await expect(page).toHaveURL(/\/app\/quotes\/checkins#[0-9a-f-]+$/);
    await expect(m.getByRole('heading', { name: 'Customers gone quiet', level: 1 })).toBeVisible();
    const fajr = m.getByRole('region', { name: 'Al Fajr Building Materials' });
    await expect(fajr).toContainText('High lost volume');
    await expect(fajr).toContainText('To procurement@alfajrbm.ae');
    await expect(fajr).toContainText('السيد سعيد');
    await expect(fajr.getByRole('button', { name: 'Put up for approval' })).toBeEnabled();
    await expect(m.getByRole('region', { name: 'Oasis Medical Supplies' })).toContainText(
      'Medium lost volume',
    );
    await expect(m.getByRole('region', { name: 'Pearl Home Furnishings' })).toContainText(
      'Medium lost volume',
    );
    await axe(page);
  });

  test('phone: the quiet customers, each a way to its check-in', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/quotes');
    const m = main(page);
    const quiet = m.getByRole('region', { name: 'Customers gone quiet' });
    await expect(quiet).toContainText('Usually 6 containers / month · last 58 days ago');
    await expect(quiet.getByRole('link', { name: /Al Fajr Building Materials.*Check-in/ })).toHaveAttribute(
      'href',
      /^\/app\/quotes\/checkins#/,
    );
    await noSideScroll(page);
    await axe(page);
    await page.goto('/app/quotes/checkins');
    await expect(m.getByRole('region', { name: 'Pearl Home Furnishings' })).toBeVisible();
    await noSideScroll(page);
    await axe(page);
  });

  test('put one up for approval, dismiss one as seasonal, and one waits for a contact', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const c = await salesCompany();
    await signedIn(page, c.owner, '/app/quotes/checkins', password);
    const m = main(page);
    await expect(
      m
        .getByRole('region', { name: 'No Email Traders' })
        .getByRole('button', { name: 'Put up for approval' }),
    ).toHaveAttribute('aria-disabled', 'true');

    const dates = m.getByRole('region', { name: 'Seasonal Dates Co' });
    await dates.getByLabel('Why dismiss').selectOption('seasonal');
    await dates.getByRole('button', { name: 'Dismiss' }).click();
    await expect(m.getByRole('status')).toContainText('Dismissed.');
    await expect(m.getByRole('region', { name: 'Seasonal Dates Co' })).toHaveCount(0);

    await m
      .getByRole('region', { name: 'Marina Tiles Trading' })
      .getByRole('button', { name: 'Put up for approval' })
      .click();
    await expect(page).toHaveURL(/\/app\/approvals\/[0-9a-f-]{36}/);
    await expect(main(page)).toContainText('Check-in: Marina Tiles Trading');
    await expect(main(page)).toContainText('rami@marina.example');
  });
});

test.describe('Suggested outcome (M10)', () => {
  test('the reading is shown with the option chosen; "Not right" clears it', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const c = await salesCompany();
    await signedIn(page, c.owner, `/app/quotes/${c.quote}`, password);
    const m = main(page);
    const note = m.getByRole('note', { name: 'Suggested outcome' });
    await expect(note).toContainText('Sales Coordinator suggests: won');
    await expect(note).toContainText('Option B · via Doha');
    await expect(note).toContainText('Fine, we take the one via Doha');
    await axe(page);
    await m.getByRole('button', { name: 'Mark as won' }).click();
    const won = page.getByRole('dialog', { name: 'Mark this quote won?' });
    await expect(won.getByLabel('Option the customer took')).toHaveValue('1');
    await won.getByRole('button', { name: 'Cancel' }).click();
    await note.getByRole('button', { name: 'Not right' }).click();
    await expect(m.getByRole('note', { name: 'Suggested outcome' })).toHaveCount(0);
  });
});

test.describe('Customers (M10)', () => {
  test('the list: views, search, filters and Horizon Foods in detail', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/customers');
    const m = main(page);
    await expect(m.getByRole('heading', { name: 'Customers', level: 1 })).toBeVisible();
    await expect(m).toContainText('29 companies');
    const table = m.getByRole('table', { name: 'Customers' });
    // 29 customers (09 §2's 30 companies less Mundra, a consignee), 10 a page; the header row counts too.
    await expect(table.getByRole('row')).toHaveCount(11);
    await expect(m).toContainText('1–10 of 29');
    // The customers gone quiet (09 §1.7), named in the bar above the list, with the way to their check-ins.
    const quiet = m.getByRole('region', { name: 'Customers gone quiet' });
    await expect(quiet).toContainText('3 regular customers have gone quiet');
    await expect(quiet).toContainText(
      'Al Fajr Building Materials, Oasis Medical Supplies and Pearl Home Furnishings',
    );
    await expect(quiet.getByRole('link', { name: 'Review check-ins' })).toHaveAttribute(
      'href',
      '/app/quotes/checkins',
    );
    await axe(page);

    // Al Majid's year (09 §1.5): 31 quotes, 39% won; its quote waits for approval.
    await m.getByRole('searchbox', { name: 'Search customers' }).fill('al majid');
    await m.getByRole('searchbox', { name: 'Search customers' }).press('Enter');
    await expect(page).toHaveURL(/q=al\+majid/);
    const majid = table.getByRole('row', { name: /Al Majid Trading/ });
    await expect(majid).toContainText('31');
    await expect(majid).toContainText('39%');
    await expect(majid).toContainText('Quote awaiting approval');

    // A contact's name finds the customer.
    await m.getByRole('searchbox', { name: 'Search customers' }).fill('daniel costa');
    await m.getByRole('searchbox', { name: 'Search customers' }).press('Enter');
    await expect(table.getByRole('row')).toHaveCount(2);

    // Gone quiet: the three, each with what they usually ship.
    await page.goto('/app/customers');
    await m
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: /Gone quiet/ })
      .click();
    await expect(page).toHaveURL(/view=quiet/);
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(table.getByRole('row', { name: /Al Fajr Building Materials/ })).toContainText(
      'Gone quiet · usually',
    );
    // Own margin rules: the 7 customer rules of the seed (09 §1.9).
    await m
      .getByRole('navigation', { name: 'Views' })
      .getByRole('link', { name: /Own margin rules/ })
      .click();
    await expect(
      m.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: /Own margin rules/ }),
    ).toContainText('7');

    await page.goto('/app/customers?q=horizon');
    await table.getByRole('link', { name: 'Horizon Foods' }).click();
    await expect(m.getByRole('heading', { name: 'Horizon Foods', level: 1 })).toBeVisible();
    await expect(m.getByRole('table', { name: 'Shipments' })).toContainText('KCS-10301');
    await expect(m.getByRole('region', { name: 'Contacts' })).toContainText('Daniel Costa');
    await expect(m.getByRole('region', { name: 'Recent quotes' })).toBeVisible();
    await axe(page);

    // Al Fajr: the Customer Service Officer's rule in Arabic, and no shipments moving.
    await page.goto('/app/customers?q=al+fajr');
    await table.getByRole('link', { name: 'Al Fajr Building Materials' }).click();
    await expect(m.getByRole('table', { name: 'Shipments' })).toContainText('Nothing moving right now');
    await expect(m.getByRole('region', { name: 'Rules for this customer' })).toContainText(
      'Answer Al Fajr Building Materials in Arabic',
    );
  });

  test('Al Noor in detail: figures, the unbilled cost, tabs and the money on its shipment', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop layout');
    await signedIn(page, DEMO.khalid, '/app/customers?q=al+noor');
    const m = main(page);
    await m
      .getByRole('table', { name: 'Customers' })
      .getByRole('link', { name: /Al Noor Trading/ })
      .click();
    await expect(m.getByRole('heading', { name: /Al Noor Trading/, level: 1 })).toBeVisible();
    // INV-20931's waiting time on KCS-10305 (09 §1.6), from the invoice's own check.
    const suggestion = m.getByRole('region', { name: 'Suggestion' });
    await expect(suggestion).toContainText('AED 600 of waiting time at port was never billed');
    await expect(suggestion).toContainText('On KCS-10305');
    await expect(suggestion.getByRole('link', { name: 'See invoice' })).toHaveAttribute(
      'href',
      /\/app\/invoices\//,
    );
    // The certificate-of-origin rule (09 §1.4) and KCS-10318's money (09 §1.4: AED 2,270 · 15.9%).
    await expect(m.getByRole('region', { name: 'Rules for this customer' })).toContainText(
      'certificate of origin',
    );
    await expect(m.getByRole('region', { name: 'Money on KCS-10318' })).toContainText('AED 2,270 · 15.9%');
    await expect(
      m.getByRole('table', { name: 'Shipments' }).getByRole('row', { name: /KCS-10318/ }),
    ).toContainText(/missing/i);
    await m
      .getByRole('navigation', { name: 'Customer sections' })
      .getByRole('link', { name: /Invoices/ })
      .click();
    await expect(page).toHaveURL(/tab=invoices/);
    await expect(m.getByRole('region', { name: 'Unpaid invoices' })).toBeVisible();
    await axe(page);
    // New quote opens with the customer chosen.
    await m.getByRole('link', { name: 'New quote' }).click();
    await expect(page).toHaveURL(/\/app\/quotes\/new\?customer=/);
    await expect(main(page).getByLabel('Customer')).toHaveValue(/[0-9a-f-]{36}/);
  });

  test('phone: the list and a customer fit the screen', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'phone layout');
    await signedIn(page, DEMO.khalid, '/app/more');
    await main(page)
      .getByRole('link', { name: /Customers/ })
      .click();
    await expect(page).toHaveURL(/\/app\/customers$/);
    const m = main(page);
    await expect(m.getByRole('region', { name: 'Customer list' })).toContainText('Al Noor Trading');
    await expect(m.getByRole('region', { name: 'Customers gone quiet' })).toBeVisible();
    await noSideScroll(page);
    await axe(page);
    await m.getByRole('searchbox', { name: 'Search customers' }).fill('horizon');
    await m.getByRole('searchbox', { name: 'Search customers' }).press('Enter');
    await m.getByRole('link', { name: /Horizon Foods/ }).click();
    await expect(m.getByRole('heading', { name: 'Horizon Foods', level: 1 })).toBeVisible();
    await expect(m.getByRole('region', { name: 'Shipment list' })).toContainText('KCS-10301');
    await noSideScroll(page);
    await axe(page);
  });

  test('edit the basics: a bad email is refused and kept, then the terms are saved', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    const c = await salesCompany();
    await signedIn(page, c.owner, `/app/customers/${c.marina}`, password);
    await main(page).getByRole('button', { name: 'Edit details' }).click();
    const details = page.getByRole('dialog', { name: 'Edit details' });
    await details.getByLabel('Emails').fill('rami@marina.example, not-an-email');
    await details.getByLabel('Payment terms (days)').fill('45');
    await details.getByRole('button', { name: 'Save' }).click();
    await expect(details.getByRole('alert')).toContainText('not an email address');
    await expect(details.getByLabel('Emails')).toHaveValue('rami@marina.example, not-an-email');
    await details.getByLabel('Emails').fill('rami@marina.example');
    await details.getByRole('button', { name: 'Save' }).click();
    await expect(details.getByRole('status')).toContainText('Saved.');
    await page.reload();
    await expect(main(page).getByRole('definition').filter({ hasText: '45 days' })).toBeVisible();
  });
});

test.describe('WhatsApp replies (M10)', () => {
  test('the filter appears while replies wait, and lists only them', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough for the flow');
    // The demo has none waiting: no tab.
    await signedIn(page, DEMO.faisal, '/app/approvals');
    await expect(page.getByRole('link', { name: /^WhatsApp replies/ })).toHaveCount(0);
    // Leave first: a list that follows the live stream (B280) may have a refresh in flight, whose answer
    // would set the session cookie again after it is cleared.
    await page.goto('about:blank');
    await page.context().clearCookies();
    const c = await salesCompany();
    await signedIn(page, c.owner, '/app/approvals', password);
    await page.getByRole('link', { name: 'WhatsApp replies 1' }).click();
    await expect(page).toHaveURL(/dept=whatsapp/);
    await expect(main(page)).toContainText('WhatsApp reply to Rami Aziz');
    await expect(main(page)).toContainText('WhatsApp to +971501234567');
  });

  test('the simulator lists customers who can write, with a voice note button', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one width is enough');
    await signedIn(page, DEMO.operator, '/ops/demo/whatsapp');
    const contacts = page.getByRole('navigation', { name: 'Conversations' });
    await contacts.getByRole('link', { name: /Daniel Costa · Horizon Foods/ }).click();
    await expect(page.getByRole('button', { name: 'Send a voice note' })).toBeVisible();
    // The owner's conversation is with the Chief of Staff: no voice notes there.
    await contacts.getByRole('link', { name: /Morning brief/ }).click();
    await expect(page.getByRole('button', { name: 'Send a voice note' })).toHaveCount(0);
  });
});
