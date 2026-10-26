import { createDb, schema, verifyDemoSeed } from '@marsa/db/admin';
import { DEMO_SCENARIOS, DEMO_TENANT } from '@marsa/fixtures';
import { and, eq, gt, inArray } from 'drizzle-orm';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';
import { RECORD, SCENARIOS_DATABASE_URL } from './scenarios-env';

// Every demo scenario (09 §3.3) run from /ops/demo as the presenter would: the input enters through the
// demo mailbox or the WhatsApp simulator, the worker runs the crew, and the row turns Done. Offline this
// proves the recordings cover the whole demo; with SCENARIO_RECORD=1 it records them from live AI.

const WAIT = RECORD ? 5 * 60_000 : 90_000;

const row = (page: Page, key: string): Locator => page.locator(`li[data-scenario="${key}"]`);

async function run(page: Page, key: string) {
  const r = row(page, key);
  await r.getByRole('button', { name: /^Run( again)?$/ }).click();
  const def = DEMO_SCENARIOS.find((s) => s.key === key)!;
  if (def.followUp) {
    await expect(r.getByRole('button', { name: def.followUp.label })).toBeVisible({ timeout: WAIT });
    await r.getByRole('button', { name: def.followUp.label }).click();
  }
  await expect(r.getByText(/^Done/)).toBeVisible({ timeout: WAIT });
  await expect(r.getByRole('link', { name: 'Show trace' })).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

// 09 §5 checks 1, 5 and 11: the fresh demo matches the canonical values and can only "send" through
// the demo adapters.
test('readiness: canonical values and demo-only adapters', async () => {
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    expect((await verifyDemoSeed(handle)).differences).toEqual([]);
    const d = handle.db;
    const [tenant] = await d
      .select({ id: schema.tenants.id, isDemo: schema.tenants.isDemo })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
    expect(tenant?.isDemo).toBe(true);
    const kinds = (
      await d
        .select({ kind: schema.connections.kind })
        .from(schema.connections)
        .where(eq(schema.connections.tenantId, tenant!.id))
    ).map((c) => c.kind);
    expect(kinds.filter((k) => !['demo_email', 'whatsapp_simulator', 'tms_mock'].includes(k))).toEqual([]);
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
  await page.getByRole('button', { name: 'Show Full package' }).click();
  await expect(page.getByRole('button', { name: 'Back to Growth' })).toBeVisible({ timeout: WAIT });
  for (const s of DEMO_SCENARIOS.filter((d) => d.full && !d.open)) {
    await test.step(`${s.number}. ${s.title}`, () => run(page, s.key));
  }
});

test('what the audience sees after the scenarios', async ({ page }) => {
  await signedIn(page, DEMO.khalid, '/app/quotes');
  const main = page.locator('main:visible');
  // 1 and 7: two new quotes drafted (Al Majid's fresh variant, the Arabic request).
  await expect(main.getByText('Q-1195')).toBeVisible();
  // 2: the trucker's invoice is held for its total.
  await page.goto('/app/invoices');
  await expect(main.getByText('INV-20977')).toBeVisible();
  // 5: approval #1 went out through the demo outbox.
  await page.goto('/app/approvals');
  await expect(main.getByText('Q-1194')).toHaveCount(0);
  // 9: the Knowledge Officer answers with a citation.
  const ask = DEMO_SCENARIOS.find((s) => s.key === 'staff_question')!.open!;
  await page.goto(ask);
  await main.getByRole('button', { name: 'Ask', exact: true }).click();
  const answer = main.getByRole('article').first();
  await expect(answer).toBeVisible({ timeout: WAIT });
  await expect(answer.getByRole('button', { name: /^Source 1/ })).toBeVisible();
});

// 09 §3.4: "Advance time" jumps the demo clock and runs the scans that would have run meanwhile.
test('Advance time runs the follow-up, chase and reminder scans on the later clock', async ({ page }) => {
  const since = new Date();
  await signedIn(page, DEMO.operator, '/ops/demo');
  const controls = page.getByRole('region', { name: 'Crew and time' });
  await controls.getByLabel('Advance by').selectOption('48');
  await controls.getByRole('button', { name: 'Advance time' }).click();
  await expect(controls.getByRole('status')).toContainText('follow-ups, chases and reminders');
  const handle = createDb(SCENARIOS_DATABASE_URL, { max: 1 });
  try {
    const names = ['quotes.followup_scan', 'requirements.scan', 'ar.overdue_scan'];
    await expect
      .poll(
        async () =>
          (
            await handle.db
              .select({ name: schema.jobEvents.jobName, status: schema.jobEvents.status })
              .from(schema.jobEvents)
              .where(
                and(
                  inArray(schema.jobEvents.jobName, names),
                  inArray(schema.jobEvents.status, ['succeeded', 'failed', 'retrying']),
                  gt(schema.jobEvents.createdAt, since),
                ),
              )
          )
            .map((e) => `${e.name}:${e.status}`)
            .sort(),
        { timeout: WAIT },
      )
      .toEqual(names.map((n) => `${n}:succeeded`).sort());
  } finally {
    await handle.close();
  }
});
