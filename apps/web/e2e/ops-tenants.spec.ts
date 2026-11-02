import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './env';
import { DEMO, linkFromEmail, signedIn } from './helpers';

// Setting a client up from the operator console (02 §2.17, 01 §6.6): the company and its owner's
// invitation, package and crew modes, the operator settings, the AI budget and the WhatsApp number.

const main = (page: Page) => page.locator('main:visible');

test.describe('Operator: a new client', () => {
  // Playwright reads the fixtures from the first argument's pattern, so it must be a pattern.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'the operator console is a desktop tool');
  });

  test('create a tenant, invite its owner, raise a crew mode, set the kill switch, budget and WhatsApp', async ({
    page,
  }) => {
    const suffix = Date.now().toString(36);
    const ownerEmail = `owner-${suffix}@gulf-forwarding.example`;
    await signedIn(page, DEMO.operator, '/ops/tenants');
    await main(page).getByRole('link', { name: 'New tenant' }).click();
    const m = main(page);
    await m.getByLabel('Company name').fill(`Gulf Forwarding ${suffix}`);
    await m.getByLabel('Short name (in links)').fill(`gulf-${suffix}`);
    await m.getByLabel('Shipment reference prefix').fill('GFL');
    await m.getByLabel("Owner's name").fill('Omar Haddad');
    await m.getByLabel("Owner's email").fill(ownerEmail);
    // A refused form keeps what was typed: only the currency needs changing (B221, pilot readiness).
    await m.getByLabel('Currency').fill('SAR');
    await m.getByRole('button', { name: 'Create and invite the owner' }).click();
    await expect(m.getByRole('alert')).toContainText('Marsa runs companies in AED');
    await expect(m.getByLabel('Company name')).toHaveValue(`Gulf Forwarding ${suffix}`);
    await m.getByLabel('Currency').fill('AED');
    await m.getByRole('button', { name: 'Create and invite the owner' }).click();
    await expect(page).toHaveURL(/\/ops\/tenants\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Gulf Forwarding ${suffix}`);
    // The owner's invitation arrived.
    const emailed = await linkFromEmail(ownerEmail, /invited you to Marsa/, '/invite/');
    expect(emailed).toMatch(/^\/invite\//);

    // When email cannot reach the owner, the operator hands over a fresh link; the emailed one stops working.
    const users = main(page).getByRole('table', { name: /^Users of / });
    const ownerRow = users.getByRole('row', { name: new RegExp(ownerEmail) });
    await expect(ownerRow).toContainText('Invited');
    await ownerRow.getByRole('button', { name: 'Get invite link' }).click();
    const link = await main(page).getByTestId('invite-link').textContent();
    expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]+$/);
    const fresh = new URL(link!).pathname;
    expect(fresh).not.toBe(emailed);
    const owner = await page.context().browser()!.newPage();
    await owner.goto(emailed);
    await expect(owner.getByText('This invite no longer works')).toBeVisible();
    await owner.goto(fresh);
    await expect(owner.getByLabel(/password/i).first()).toBeVisible();
    await expect(owner.getByText('This invite no longer works')).toHaveCount(0);
    await owner.close();

    const crew = main(page).getByRole('region', { name: 'Crew members' });
    const modeOfCoordinator = crew.getByLabel('Mode of Operations Coordinator');
    await expect(modeOfCoordinator).toHaveValue('draft_only');
    // Active needs the company's golden test (D9), from the console as from the crew page.
    await modeOfCoordinator.selectOption('normal');
    await modeOfCoordinator.locator('xpath=ancestor::form').getByRole('button', { name: 'Set' }).click();
    await expect(crew.getByText(/Run this company's golden test first/)).toBeVisible();
    await modeOfCoordinator.selectOption('off');
    await modeOfCoordinator.locator('xpath=ancestor::form').getByRole('button', { name: 'Set' }).click();
    await expect(crew.getByText('Mode saved.')).toBeVisible();

    const settings = main(page).getByRole('region', { name: 'Operator settings' });
    await settings.getByLabel(/Outbound kill switch/).check();
    await settings.getByLabel('Median first reply (minutes)').fill('200');
    await settings.getByRole('button', { name: 'Save operator settings' }).click();
    await expect(settings.getByText('Saved.')).toBeVisible();
    await page.reload();
    await expect(
      main(page)
        .getByRole('region', { name: 'Operator settings' })
        .getByLabel(/Outbound kill switch/),
    ).toBeChecked();
    await expect(main(page).getByRole('region', { name: 'Settings', exact: true })).toContainText(
      '"outboundKillSwitch": true',
    );

    const budget = main(page).getByRole('region', { name: 'AI budget' });
    await budget.getByLabel('Monthly budget (USD)').fill('80');
    await budget.getByRole('button', { name: 'Save budget' }).click();
    await expect(budget.getByText('Budget saved.')).toBeVisible();

    const conns = main(page).getByRole('region', { name: 'Connections' });
    await conns.getByText('Set up WhatsApp Business').click();
    await conns.getByLabel('Phone number id').fill('123456789012');
    await conns.getByLabel('Business number').fill('+97140000099');
    await conns.getByLabel('Permanent access token').fill('EAAG-test-token-that-is-long-enough');
    await conns.getByRole('button', { name: 'Connect WhatsApp' }).click();
    await expect(conns.getByText('Connected. The credentials are stored encrypted.')).toBeVisible();
    await page.reload();
    await expect(
      main(page).getByRole('region', { name: 'Connections' }).locator('.ctl').filter({ hasText: 'whatsapp' }),
    ).toContainText('Connected');
    await expect(page.locator('body')).not.toContainText('EAAG-test-token');
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('delete a company: name and password, 7 days to cancel, listed as deleting; the demo company has no delete (B225)', async ({
    page,
  }) => {
    const suffix = Date.now().toString(36);
    const name = `Leaving Freight ${suffix}`;
    await signedIn(page, DEMO.operator, '/ops/tenants/new');
    const m = main(page);
    await m.getByLabel('Company name').fill(name);
    await m.getByLabel('Short name (in links)').fill(`leaving-${suffix}`);
    await m.getByLabel('Shipment reference prefix').fill('LFL');
    await m.getByLabel("Owner's name").fill('Huda Saleh');
    await m.getByLabel("Owner's email").fill(`owner-${suffix}@leaving-freight.example`);
    await m.getByRole('button', { name: 'Create and invite the owner' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);

    const danger = main(page).getByRole('region', { name: 'Danger zone' });
    const typed = danger.getByLabel(`Type ${name} to confirm`);
    const submit = async () => {
      await danger.getByRole('button', { name: 'Delete company' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Delete company' }).click();
    };
    await typed.fill('Leaving Freight');
    await danger.getByLabel('Your password').fill(E2E_PASSWORD);
    await submit();
    await expect(danger.getByRole('alert')).toContainText(`Type the company’s name exactly: ${name}`);
    await typed.fill(name);
    await danger.getByLabel('Your password').fill('not-my-password');
    await submit();
    await expect(danger.getByRole('alert')).toContainText('Your password is not right.');

    await danger.getByLabel('Your password').fill(E2E_PASSWORD);
    await danger.getByRole('button', { name: 'Delete company' }).click();
    await expect(page.getByRole('dialog')).toContainText(`Delete ${name}?`);
    await expect(page.getByRole('dialog')).toContainText('you can cancel and nothing is lost');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete company' }).click();
    // The form gives way to the scheduled deletion and its Cancel.
    await expect(danger.getByRole('button', { name: 'Cancel deletion' })).toBeVisible();
    await page.reload();
    await expect(main(page)).toContainText('Deleting after');
    await expect(danger).toContainText('Deletion scheduled');

    await page.goto('/ops/tenants');
    await expect(main(page).getByRole('row', { name: new RegExp(name) })).toContainText('Deleting');

    await main(page)
      .getByRole('link', { name: new RegExp(name) })
      .click();
    await danger.getByRole('button', { name: 'Cancel deletion' }).click();
    await expect(danger.getByRole('button', { name: 'Delete company' })).toBeVisible();
    await page.reload();
    await expect(main(page)).not.toContainText('Deleting after');
    await expect(danger.getByRole('button', { name: 'Delete company' })).toBeVisible();

    await page.goto('/ops/tenants');
    await main(page).getByRole('link', { name: 'Kanzara Cargo Services' }).first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kanzara Cargo Services');
    const demoDanger = main(page).getByRole('region', { name: 'Danger zone' });
    await expect(demoDanger.getByRole('link', { name: 'Reset' })).toBeVisible();
    await expect(demoDanger.getByRole('button', { name: 'Delete company' })).toHaveCount(0);
  });
});
