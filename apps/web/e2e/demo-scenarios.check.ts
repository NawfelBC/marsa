import { DEMO_SCENARIOS } from '@marsa/fixtures';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';
import { RECORD } from './scenarios-env';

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
