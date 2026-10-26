import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// The evals console (07 §4.10): "Run suite" queues the same run as pnpm eval, on recordings; the run
// shows in the list with its pass rate and opens to its fields and failed cases. The quality page shows
// every signal (07 §4.6).

const main = (page: Page) => page.locator('main:visible');

test('run a suite on recordings and open the run', async ({ page }) => {
  test.setTimeout(120_000);
  await signedIn(page, DEMO.operator, '/ops/evals');
  const form = main(page).getByRole('region', { name: 'Run a suite' });
  await form.getByLabel('Suite').selectOption('tender.normalize_locations');
  await form.getByLabel('Provider').selectOption('fake');
  await form.getByRole('button', { name: 'Run suite' }).click();
  await expect(form.getByRole('status')).toContainText('Started');
  const runs = main(page).getByRole('table', { name: 'Eval runs' });
  await expect
    .poll(
      async () => {
        await page.reload();
        return runs
          .getByRole('row')
          .filter({ hasText: 'tender.normalize_locations' })
          .filter({ hasText: '%' })
          .count();
      },
      { timeout: 90_000, intervals: [2_000] },
    )
    .toBeGreaterThan(0);
  await runs.getByRole('link', { name: 'tender.normalize_locations' }).first().click();
  await expect(main(page).getByRole('table', { name: 'Accuracy per field' })).toBeVisible();
  await expect(main(page).getByRole('region', { name: 'Failed cases' })).toBeVisible();
});

test('the quality page shows every signal', async ({ page }) => {
  await signedIn(page, DEMO.operator, '/ops/quality');
  for (const name of [
    'Approval outcomes',
    'Needs review',
    'Extraction corrections',
    'Check outcomes',
    'Linking',
    'Eval history',
    'Memory',
    'Latency to first draft',
  ])
    await expect(main(page).getByRole('region', { name, exact: true })).toBeVisible();
  await expect(main(page).getByText('Signals to come')).toHaveCount(0);
});
