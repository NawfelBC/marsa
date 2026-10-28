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

  test('renders the components themselves, not just the section titles', async ({ page }) => {
    await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Mission Control', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(
      page.getByRole('progressbar', { name: 'Drafts approved without edits' }).first(),
    ).toBeVisible();
    await expect(page.getByRole('table', { name: 'Sample shipments' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Mode' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Draft reply' })).toBeVisible();
    await expect(page.getByRole('switch')).toHaveCount(5);
    await expect(page.getByRole('tablist', { name: 'Crew member sections' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
    await expect(page.getByRole('figure', { name: 'Top-level phone screen' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Actions' })).toBeVisible();
    await expect(page.getByText('Reference: MR-')).toBeVisible();
  });

  test('a disabled control with a reason stays focusable and announces why', async ({ page }) => {
    const locked = page.getByRole('switch', { name: 'WhatsApp status replies without review' });
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await expect(locked).toHaveAccessibleDescription(
      'Available after your go-live review with your Marsa operator',
    );
    // aria-disabled keeps it focusable; activating it from the keyboard changes nothing.
    await locked.focus();
    await expect(locked).toBeFocused();
    await page.keyboard.press('Space');
    await expect(locked).toHaveAttribute('aria-checked', 'false');
    const button = page.getByRole('button', { name: 'Disabled' }).first();
    await expect(button).toHaveAccessibleDescription('Needs a manager');
  });

  test('loads the kit fonts and tokens', async ({ page }) => {
    const body = await page.evaluate(() => {
      const style = getComputedStyle(document.body);
      return { background: style.backgroundColor, font: style.fontFamily };
    });
    // Dark is the default for every page but the marketing ones; --bg is #0F1012.
    expect(body.background).toBe('rgb(15, 16, 18)');
    expect(body.font.toLowerCase()).toContain('geist');
    await page.evaluate(() => document.fonts.ready);
    const family = body.font.split(',')[0]!.trim();
    expect(await page.evaluate((f) => document.fonts.check(`550 16px ${f}`), family)).toBe(true);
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

  test('phone controls have touch targets of at least 44px', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'phone-only rule');
    const phone = page.getByRole('figure', { name: 'Top-level phone screen' });
    const targets = [
      phone.getByRole('button', { name: 'Search' }),
      phone.getByRole('link', { name: /Needs attention/ }),
      phone.getByRole('link', { name: 'See all 7' }),
      phone.getByRole('switch', { name: 'Require supplier TRN' }),
      phone.getByRole('link', { name: 'Weekly' }),
      phone.getByRole('button', { name: 'Approve & send' }),
    ];
    for (const target of targets) {
      // Centre it, so sticky bars inside the phone frame cannot cover it.
      await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const hit = await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const inside = (x: number, y: number) => {
          const found = document.elementFromPoint(x, y);
          return found !== null && (found === el || el.contains(found));
        };
        // 22px above and below the centre must still hit the control: a 44px tall target.
        return { top: inside(cx, cy - 21.5), bottom: inside(cx, cy + 21.5) };
      });
      expect(hit, await target.evaluate((el) => el.outerHTML.slice(0, 80))).toEqual({
        top: true,
        bottom: true,
      });
    }
  });

  test('visual record of the kit', async ({ page }, testInfo) => {
    await page.evaluate(() => document.fonts.ready);
    // The committed records in docs/screenshots change only on purpose (RECORD_SCREENSHOTS=1).
    const name = `m0-kit-${testInfo.project.name}.png`;
    if (process.env.RECORD_SCREENSHOTS) mkdirSync(SCREENSHOTS, { recursive: true });
    const path = process.env.RECORD_SCREENSHOTS ? `${SCREENSHOTS}${name}` : testInfo.outputPath(name);
    await page.screenshot({ path, fullPage: true });
  });
});
