import { createDb, schema } from '@marsa/db/admin';
import { DEMO_TENANT } from '@marsa/fixtures';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { ApprovalKind } from '@marsa/core/enums';
import { and, eq, sql } from 'drizzle-orm';
import { confirmDialog, DEMO, signedIn } from './helpers';
import { RECORD, SCENARIOS_DATABASE_URL } from './scenarios-env';

// The 20-minute demo (09 §4.1) walked as the presenter gives it, after the scenario check: reset, then
// Mission Control, scenario 1 and its quote approved, the weight mismatch's correction sent, the
// trucker's invoice, the brief and the owner's YES on WhatsApp, the crew page and the reports, and the
// phone checks of 09 §5 #6. Offline from recordings; SCENARIO_RECORD=1 records what is new.

const WAIT = RECORD ? 5 * 60_000 : 90_000;

test.describe.configure({ mode: 'serial' });

async function as(browser: Browser, email: string, next: string, phone = false): Promise<Page> {
  const ctx = await browser.newContext(
    phone
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { viewport: { width: 1440, height: 900 } },
  );
  const page = await ctx.newPage();
  await signedIn(page, email, next);
  return page;
}

/** The send_quote approval of a quote, by the quote's number. */
async function approvalForQuote(number: string): Promise<{ id: string }> {
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const rows = await handle.db.execute<{ id: string }>(sql`
      select a.id from approvals a join quotes q on q.id::text = a.payload->>'quoteId'
      where q.number = ${number} and a.kind = 'send_quote' and a.status = 'pending'
      order by a.created_at desc limit 1`);
    if (!rows.rows[0]) throw new Error(`No pending approval for ${number}`);
    return rows.rows[0];
  } finally {
    await handle.close();
  }
}

async function statusOf(approvalId: string): Promise<string | undefined> {
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const [row] = await handle.db
      .select({ status: schema.approvals.status })
      .from(schema.approvals)
      .where(eq(schema.approvals.id, approvalId));
    return row?.status;
  } finally {
    await handle.close();
  }
}

/** An approval's status, read from the database, for the waits the screens do not show. */
async function approvalStatus(title: RegExp | string, kind: ApprovalKind) {
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const [tenant] = await handle.db
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
    const rows = await handle.db
      .select({
        id: schema.approvals.id,
        title: schema.approvals.title,
        summary: schema.approvals.summary,
        status: schema.approvals.status,
      })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.tenantId, tenant!.id), eq(schema.approvals.kind, kind)));
    return rows.filter((r) =>
      typeof title === 'string'
        ? `${r.title} ${r.summary}`.includes(title)
        : title.test(`${r.title} ${r.summary}`),
    );
  } finally {
    await handle.close();
  }
}

test('the 20-minute demo, desktop, from a fresh reset', async ({ browser }) => {
  test.setTimeout(RECORD ? 30 * 60_000 : 10 * 60_000);
  const ops = await as(browser, DEMO.operator, '/ops/demo');
  // Setup (09 §5 #1): reset to the canonical state; seed:verify green.
  const dates = ops.getByRole('region', { name: 'Reset and dates' });
  await dates.getByLabel('Tuesday 27 October 2026, 09:46 (the mockups)').check();
  await dates.getByRole('button', { name: 'Reset to canonical state' }).click();
  await confirmDialog(ops, 'Reset');
  await expect(dates.getByText('seed:verify passed')).toBeVisible({ timeout: 120_000 });

  const laptop = await as(browser, DEMO.faisal, '/app');
  const main = laptop.locator('main:visible');
  // 2:00 Mission Control.
  await expect(main).toContainText('571');

  // 4:00 Scenario 1 from the hidden window; the Pricing Officer drafts Q-1195.
  await ops.goto('/ops/demo');
  const s1 = ops.locator('li[data-scenario="quote_request"]');
  await s1.getByRole('button', { name: /^Run( again)?$/ }).click();
  await expect(s1.getByText(/^Done/)).toBeVisible({ timeout: WAIT });

  // 7:00 Approvals → the new quote → Approve & send; the outbox shows it.
  const q1195 = await approvalForQuote('Q-1195');
  await laptop.goto(`/app/approvals/${q1195.id}`);
  await main.getByRole('button', { name: 'Approve & send' }).first().click();
  await laptop
    .getByRole('dialog', { name: 'Approve & send?' })
    .getByRole('button', { name: 'Approve & send' })
    .click();
  // The screen moves on to the next decision; the send itself is the worker's.
  await expect.poll(() => statusOf(q1195.id), { timeout: 60_000 }).toBe('executed');
  await ops.goto('/ops/demo/outbox');
  await expect(ops.locator('main')).toContainText('Q-1195');

  // 10:00 The weight mismatch: the correction request goes out from the check.
  await laptop.goto('/app/shipments/KCS-10342');
  await main
    .getByRole('link', { name: /mismatch|Document check/i })
    .first()
    .click();
  await main.getByRole('button', { name: 'Send correction request' }).click();
  await laptop
    .getByRole('dialog', { name: 'Send the correction request?' })
    .getByRole('button', { name: 'Send' })
    .click();
  await expect
    .poll(async () => (await approvalStatus(/B\/L|correct/i, 'resolve_mismatch')).map((a) => a.status), {
      timeout: 30_000,
    })
    .toContainEqual(expect.stringMatching(/approved|executing|executed/));

  // 12:30 The trucker's invoice: AED 2,150 too much.
  await laptop.goto('/app/invoices');
  await main.getByText('INV-20931').first().click();
  await expect(main).toContainText('2,150');

  // 15:00 The brief now, then the owner approves the Al Majid quote with YES (D6).
  await ops.goto('/ops/demo/whatsapp');
  const owner = ops.getByRole('region', { name: /Conversation with Mr\. Khalid/ });
  // The seeded history holds a brief for every past day, each "Good morning" with nothing to decide (and
  // the simulator shows the latest messages only): wait for today's, which lists the Al Majid quote to decide.
  await ops.getByRole('button', { name: 'Send brief now' }).click();
  // Live, the Chief of Staff words the item its own way: what matters is that the quote is listed.
  await expect(owner.locator('.wa-brief').last()).toContainText(/Needs a decision today[\s\S]*Al Majid/, {
    timeout: WAIT,
  });
  await owner.getByRole('textbox', { name: 'Message' }).fill('Approve the Al Majid quote');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(owner).toContainText('Reply YES to send Q-1194', { timeout: WAIT });
  await owner.getByRole('textbox', { name: 'Message' }).fill('YES');
  await owner.getByRole('button', { name: 'Send' }).click();
  await expect(owner).toContainText('Quote Q-1194 was sent', { timeout: WAIT });

  // 17:00 The crew page's pending rule, then the reports.
  await laptop.goto('/app/crew/pricing_officer');
  await main
    .getByRole('navigation', { name: 'Pricing Officer sections' })
    .getByRole('link', { name: 'What it learned' })
    .click();
  await expect(main).toContainText('Put the cheapest option first for Al Majid Trading');
  await laptop.goto('/app/reports');
  await expect(main).toContainText(/staff time freed/i);
});

test('the phone (09 §5 #6): Mission Control, approvals, a decision, the tab bar', async ({ browser }) => {
  const phone = await as(browser, DEMO.faisal, '/app', true);
  const main = phone.locator('main:visible');
  await expect(main).toContainText(/need your decision/);
  await phone
    .getByRole('link', { name: /Approvals/ })
    .first()
    .click();
  await expect(phone).toHaveURL(/\/app\/approvals/);
  await main
    .getByRole('link')
    .filter({ hasText: /Q-|Quote|invoice|chase|WhatsApp/i })
    .first()
    .click();
  const decision = phone.getByRole('group', { name: 'Decision' });
  await expect(decision).toBeVisible();
  // An approval's own screen has the decision bar instead of the tab bar: back to the list first.
  await phone.getByRole('link', { name: 'Back to approvals' }).first().click();
  for (const tab of ['Shipments', 'Invoices', 'More', 'Home'])
    await phone.getByRole('navigation').getByRole('link', { name: tab }).last().click();
  await expect(phone).toHaveURL(/\/app$/);
});
