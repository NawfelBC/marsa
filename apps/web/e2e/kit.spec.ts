import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const SECTIONS = [
  'Colour tokens',
  'Typography',
  'Buttons',
  'Chips, dots and checks',
  'Icon tiles and crew icons',
  'List rows',
  'Data table',
  'Fields and insets',
  'Timeline',
  'Forms',
  'Segmented controls, tabs and switches',
  'App frame pieces',
  'Dialog and toasts',
  'Empty, error and loading states',
  'Phone shell',
];

const SCREENSHOTS = fileURLToPath(new URL('../../../docs/screenshots/', import.meta.url));

test.describe('/dev/kit', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/dev/kit');
  });

  test('renders every component section', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Marsa UI kit' })).toBeVisible();
    for (const name of SECTIONS) {
      await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
    }
  });

  test('loads the kit fonts and tokens', async ({ page }) => {
    const body = await page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return { background: style.backgroundColor, font: style.fontFamily };
    });
    expect(body.background).toBe('rgb(22, 23, 26)');
    expect(body.font.toLowerCase()).toContain('manrope');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('600 16px Manrope'))).toBe(true);
  });

  test('the page never scrolls sideways', async ({ page }) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('has no serious or critical accessibility violations', async ({ page }) => {
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });

  test('switches, tabs, dialog and toasts work', async ({ page }) => {
    const toggle = page.getByRole('switch', { name: 'Every quote to a customer' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('switch', { name: 'WhatsApp status replies without review' })).toBeDisabled();

    const tablist = page.getByRole('tablist', { name: 'Crew member sections' });
    await tablist.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tablist.getByRole('tab', { name: 'Rules it follows' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('tabpanel')).toContainText('Rules it follows panel');

    await page.getByRole('button', { name: 'Open dialog' }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve below the minimum margin?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await page.getByRole('button', { name: 'Error toast' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'MR-7K2Q-9XH4' });
    await expect(alert).toBeVisible();
    await alert.getByRole('button', { name: 'Dismiss' }).click();
    await expect(alert).toBeHidden();
  });

  test('segmented control switches the selected period', async ({ page }) => {
    const group = page.getByRole('group', { name: 'Period' }).first();
    await group.getByRole('button', { name: 'Week' }).click();
    await expect(group.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('visual record of the kit', async ({ page }, testInfo) => {
    await page.evaluate(() => document.fonts.ready);
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: `${SCREENSHOTS}m0-kit-${testInfo.project.name}.png`, fullPage: true });
  });
});
