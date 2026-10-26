import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DEMO, signedIn } from './helpers';

// M12: the Crew page and crew member pages on the demo company (09 §1.5 Crew), at 1440 and 390.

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
