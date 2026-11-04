import { createDb, schema, verifyDemoSeed } from '@marsa/db/admin';
import { DEMO_SCENARIOS, DEMO_TENANT } from '@marsa/fixtures';
import { and, eq, sql } from 'drizzle-orm';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { confirmDialog, DEMO, signedIn } from './helpers';
import { CANONICAL, RECORD, SCENARIOS_DATABASE_URL } from './scenarios-env';

// Every demo scenario (09 §3.3) run from /ops/demo as the presenter would: the input enters through the
// demo mailbox or the WhatsApp simulator, the worker runs the crew, and the row turns Done. Offline this
// proves the recordings cover the whole demo; with SCENARIO_RECORD=1 it records them from live AI.

const WAIT = RECORD ? 5 * 60_000 : 90_000;

const row = (page: Page, key: string): Locator => page.locator(`tr[data-scenario="${key}"]`);

async function run(page: Page, key: string) {
  const r = row(page, key);
  await r.getByRole('button', { name: /^Run( again)?:/ }).click();
  const def = DEMO_SCENARIOS.find((s) => s.key === key)!;
  if (def.followUp) {
    await expect(r.getByRole('button', { name: def.followUp.label })).toBeVisible({ timeout: WAIT });
    await r.getByRole('button', { name: def.followUp.label }).click();
  }
  await expect(r.getByText(/^Done/)).toBeVisible({ timeout: WAIT });
  // The trace's short code links to it.
  await expect(r.getByRole('link', { name: /^MR-/ })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

// 09 §5 checks 1, 5 and 11: the fresh demo matches the canonical values and can only "send" through
// the demo adapters.
test('readiness: canonical values and demo-only adapters', async () => {
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    // 09's values are the canonical anchor's; a shifted or later-in-the-day seed checks the adapters only.
    if (CANONICAL) expect((await verifyDemoSeed(handle)).differences).toEqual([]);
    const d = handle.db;
    const [tenant] = await d
      .select({ id: schema.tenants.id, isDemo: schema.tenants.isDemo })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
    expect(tenant?.isDemo).toBe(true);
    const connections = await d
      .select({ kind: schema.connections.kind, secret: schema.connections.credentialsEncrypted })
      .from(schema.connections)
      .where(eq(schema.connections.tenantId, tenant!.id));
    // No real mailbox or WhatsApp number, and no stored sign-in anywhere: the outbound factories give a
    // demo tenant only the demo outbox, the simulator and the demo accounting adapter.
    expect(connections.filter((c) => ['outlook', 'gmail', 'whatsapp'].includes(c.kind))).toEqual([]);
    expect(connections.filter((c) => c.secret !== null).map((c) => c.kind)).toEqual([]);
  } finally {
    await handle.close();
  }
});

test('every scenario runs to Done from the demo controls', async ({ page }) => {
  await signedIn(page, DEMO.operator, '/ops/demo');
  const scenarios = page.getByRole('region', { name: 'Scenarios' });
  await expect(scenarios).toBeVisible();
  // The Growth story first (as the 20-minute demo runs it), then the Full package's two.
  for (const s of DEMO_SCENARIOS.filter((d) => !d.full && !d.open)) {
    await test.step(`${s.number}. ${s.title}`, () => run(page, s.key));
  }
  // 10 §6.1: quote request → approval in under 15 s offline (the row's elapsed time).
  if (!RECORD) {
    // The Elapsed cell: "12 s".
    const elapsed = await row(page, 'quote_request').getByRole('cell').nth(4).textContent();
    const seconds = Number(/^(\d+) s$/.exec(elapsed?.trim() ?? '')?.[1] ?? 999);
    expect(seconds, `scenario 1 took ${elapsed}`).toBeLessThan(15);
  }
  const pkg = page.getByRole('region', { name: 'Controls' }).getByRole('group', { name: 'Package' });
  await pkg.getByRole('button', { name: 'Full' }).click();
  await expect(pkg.getByRole('button', { name: 'Full' })).toHaveAttribute('aria-pressed', 'true', {
    timeout: WAIT,
  });
  for (const s of DEMO_SCENARIOS.filter((d) => d.full && !d.open)) {
    await test.step(`${s.number}. ${s.title}`, () => run(page, s.key));
  }
});

// 09 §5 #2: offline, nothing went out to an AI provider: every call was answered from a recording.
test('offline, every AI call was answered from the recordings', async () => {
  test.skip(RECORD, 'recording calls the live provider');
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const rows = await handle.db.execute<{ provider: string; n: number }>(
      sql`select provider, count(*)::int as n from ai_calls where created_at > now() - interval '2 hours' group by provider`,
    );
    expect(rows.rows.filter((r) => r.provider !== 'fake')).toEqual([]);
  } finally {
    await handle.close();
  }
});

test('what the audience sees after the scenarios', async ({ page }) => {
  await signedIn(page, DEMO.khalid, '/app/quotes');
  const main = page.locator('main:visible');
  // 1 and 7: two new quotes drafted (Al Majid's fresh variant, the Arabic request).
  await expect(main.getByText('Q-1195')).toBeVisible();
  // 2: the trucker's invoice is held for its total.
  await page.goto('/app/invoices');
  await expect(main.getByText('INV-20977').first()).toBeVisible();
  // 5: approval #1 went out through the demo outbox.
  await page.goto('/app/approvals');
  await expect(main.getByText('Q-1194')).toHaveCount(0);
  // 10 (M14): Q-1197 priced from rate memory; Approve waits for "I confirm this rate".
  await page.goto('/app/approvals');
  await main
    .getByRole('link', { name: /^Quote ready: Sea FCL SHK → KLF/ })
    .first()
    .click();
  await expect(main.getByRole('link', { name: 'Q-1197' }).first()).toBeVisible({ timeout: WAIT });
  const memory = main.getByRole('status').filter({ hasText: 'Price from rate memory' }).first();
  await expect(memory).toBeVisible({ timeout: WAIT });
  await expect(memory).toContainText('Pearl River Pacific Logistics');
  const approve = page.locator('#approval-approve');
  await expect(approve).toBeDisabled();
  await memory.getByRole('checkbox', { name: 'I confirm this rate' }).check();
  await expect(approve).toBeEnabled();
  // 9: the Knowledge Officer answers with a citation.
  const ask = DEMO_SCENARIOS.find((s) => s.key === 'staff_question')!.open!;
  await page.goto(ask);
  await main.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = main.getByRole('article').first();
  await expect(answer).toBeVisible({ timeout: WAIT });
  await expect(answer.getByRole('button', { name: /^Source 1/ })).toBeVisible();
});

// M16 (B264): scenario 13's advisory read and matched; the two seeded Meridian advisories next to it; the
// notices and revised quotes it drafted wait in Approvals.
test('Disruption Watch: the advisory read, what it touches, its drafts in Approvals', async ({ page }) => {
  await signedIn(page, DEMO.khalid, '/app/advisories');
  const main = page.locator('main:visible');
  await expect(main.getByText('Customer Advisory: War Risk Surcharge, Arabian Gulf').first()).toBeVisible();
  await expect(main.getByText(/Emergency Operations Surcharge, Arabian Gulf/).first()).toBeVisible();
  await main
    .getByRole('row', { name: /War Risk Surcharge/ })
    .getByRole('link')
    .first()
    .click();
  await expect(page).toHaveURL(/\/app\/advisories\/[0-9a-f-]{36}$/);
  await expect(main.getByText(/open quotes?, \d+ shipments? affected/).first()).toBeVisible({
    timeout: WAIT,
  });
  await expect(main.getByText(/War Risk Surcharge \(WRS\)/).first()).toBeVisible();
  await expect(main.getByText(/Notices to the customers and revised quotes were drafted/)).toBeVisible({
    timeout: WAIT,
  });
  await page.goto('/app/approvals');
  await expect(
    main.getByText(/about Meridian Container Line’s update|about Meridian Container Line's update/).first(),
  ).toBeVisible();
});

// M15 (B259, B260): scenarios 11 and 12 past their first step. The batch is approved; the simulated
// suppliers answer (fast); their offers are read and compared per leg and the quote drafted from the best
// of each; Maas's WhatsApp text, pasted, prices it again. Scenario 12 is all-in from agents in China.
test('rate procurement: batches approved, replies read, quotes drafted leg by leg', async ({ browser }) => {
  const operator = await browser.newPage();
  await signedIn(operator, DEMO.operator, '/ops/demo');
  const pace = operator
    .getByRole('region', { name: 'Controls' })
    .getByRole('group', { name: 'Supplier replies' });
  await pace.getByRole('button', { name: 'Fast' }).click();
  await expect(pace.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'true', {
    timeout: WAIT,
  });
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  const d = handle.db;
  const page = await browser.newPage();
  try {
    await signedIn(page, DEMO.sara, '/app/approvals');
    const batches = await d
      .select({
        id: schema.approvals.id,
        subjectId: schema.approvals.subjectId,
        title: schema.approvals.title,
      })
      .from(schema.approvals)
      .where(and(eq(schema.approvals.kind, 'send_rate_requests'), eq(schema.approvals.status, 'pending')));
    const sea = batches.find((b) => b.title.includes('Rotterdam'));
    const air = batches.find((b) => !b.title.includes('Rotterdam'));
    expect(sea, 'scenario 11 drafted its batch').toBeDefined();
    expect(air, 'scenario 12 drafted its batch').toBeDefined();
    for (const b of [sea!, air!]) {
      await page.goto(`/app/approvals/${b.id}`);
      await page.locator('#approval-approve').click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Approve/ })
        .click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    const quoteOf = async (rateRequestId: string) =>
      (
        await d
          .select({ id: schema.quotes.id, status: schema.quotes.status, options: schema.quotes.options })
          .from(schema.quotes)
          .innerJoin(schema.rateRequests, eq(schema.rateRequests.quoteId, schema.quotes.id))
          .where(eq(schema.rateRequests.id, rateRequestId))
      )[0]!;
    for (const b of [sea!, air!])
      await expect
        .poll(async () => (await quoteOf(b.subjectId!)).status, { timeout: WAIT * 3 })
        .toBe('pending_approval');
    const seaQuote = await quoteOf(sea!.subjectId!);
    expect((seaQuote.options as Array<{ label: string }>)[0]!.label).toBe(
      'Option A · Meridian Container Line, 24 days',
    );
    const [plan] = await d
      .select({ legs: schema.rateRequests.legs })
      .from(schema.rateRequests)
      .where(eq(schema.rateRequests.id, air!.subjectId!));
    expect((plan!.legs as { bundled: boolean }).bundled).toBe(true);

    // Maas Cargo's WhatsApp answer, pasted from the panel /ops/demo shows.
    await operator.reload();
    const text = await operator
      .getByRole('region', { name: 'Rate procurement' })
      .locator('pre')
      .textContent();
    await page.goto(`/app/quotes/${seaQuote.id}`);
    const rates = page.locator('main:visible').getByRole('region', { name: 'Supplier rates' });
    await rates.getByText('Add a reply that came by WhatsApp').click();
    await rates.getByLabel('Supplier').selectOption({ label: 'Maas Cargo Partners' });
    await rates.getByLabel('Their message').fill(text!);
    await rates.getByRole('button', { name: 'Add reply' }).click();
    await expect(rates.getByText('Added. The Procurement Officer is reading it.')).toBeVisible({
      timeout: WAIT,
    });
    await expect
      .poll(
        async () =>
          (
            await d.execute<{ n: number }>(
              sql`select count(*)::int as n from rate_responses where source = 'pasted' and rate_request_id = ${sea!.subjectId}`,
            )
          ).rows[0]!.n,
        { timeout: WAIT },
      )
      .toBe(1);
    await expect
      .poll(async () => (await quoteOf(sea!.subjectId!)).status, { timeout: WAIT * 2 })
      .toBe('pending_approval');
  } finally {
    await handle.close();
    await page.close();
    await operator.close();
  }
});

// 09 §3.4: "Advance time" jumps the demo clock and runs the scans that would have run meanwhile.
test('Advance time runs the follow-up, chase and reminder scans on the later clock', async ({ page }) => {
  const since = new Date();
  await signedIn(page, DEMO.operator, '/ops/demo');
  const controls = page.getByRole('region', { name: 'Controls' });
  await controls.getByRole('button', { name: '+2 days' }).click();
  await confirmDialog(page, 'Advance 2 days');
  await expect(controls.getByRole('status')).toContainText('follow-ups, chases and reminders');
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const names = ['quotes.followup_scan', 'requirements.scan', 'ar.overdue_scan', 'rates.deadline_check'];
    // These scans are quiet (successes are not written to job_events): the queue says how they ended.
    await expect
      .poll(
        async () =>
          (
            await handle.db.execute<{ name: string; state: string }>(sql`
              select name, state from pgboss.job
              where name in ${names} and data->>'force' = 'true' and created_on > ${since.toISOString()}`)
          ).rows
            .map((r) => `${r.name}:${r.state}`)
            .sort(),
        { timeout: WAIT },
      )
      .toEqual(names.map((n) => `${n}:completed`).sort());
    // M15: Dhow Point never answered scenario 11's request: 4 working hours on, its follow-up is drafted.
    const followUps = await handle.db.execute<{ title: string }>(
      sql`select title from approvals where kind = 'send_email' and title like 'Follow up Dhow Point Shipping on RR-%'`,
    );
    expect(followUps.rows.length).toBe(1);
  } finally {
    await handle.close();
  }
});
