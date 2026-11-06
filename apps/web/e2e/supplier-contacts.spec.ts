import AxeBuilder from '@axe-core/playwright';
import { planLegs } from '@marsa/core/freight';
import { newTraceId } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { DEMO_TENANT } from '@marsa/fixtures';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { animationsSettled, confirmDialog, DEMO, signedIn, uniqueEmail } from './helpers';

// Per-leg supplier contacts on screen (B271–B276). On the seeded demo: Tidewell's page (contacts grouped
// by leg, the routing preview) and Q-1170's legs and contacts (three legs, three people, each with its
// reason), at 1440 and 390 in both themes. In a company of its own: adding, tagging, the default,
// deactivating, the per-leg setting, a suggestion confirmed, and "Change contact" on a waiting batch
// (drafted again by the worker; nothing is sent).

const main = (page: Page) => page.locator('main:visible');
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;
const password = 'contacts-password-123';

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

async function axe(page: Page) {
  await animationsSettled(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
}

const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

let demo: { tidewell: string; q1170: string };
let own: {
  owner: string;
  supplier: string;
  quoteId: string;
  approvalId: string;
  rateRequestId: string;
  mailboxContact: string;
  deskContact: string;
  suggested: string;
};

test.beforeAll(async () => {
  await withDb(async (db) => {
    const raw = rawDb(db);
    const [tenant] = await raw
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, DEMO_TENANT.slug));
    const [tidewell] = await raw
      .select({ id: schema.organizations.id })
      .from(schema.organizations)
      .where(
        and(
          eq(schema.organizations.tenantId, tenant!.id),
          eq(schema.organizations.name, 'Tidewell Line Agencies'),
        ),
      );
    const [q1170] = await raw
      .select({ id: schema.quotes.id })
      .from(schema.quotes)
      .where(and(eq(schema.quotes.tenantId, tenant!.id), eq(schema.quotes.number, 'Q-1170')));
    demo = { tidewell: tidewell!.id, q1170: q1170!.id };

    // A company of its own for the changes.
    const t = await createTestTenant(db, { name: 'Contacts Test Freight' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await raw
      .insert(schema.tenantCrew)
      .values({ tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' });
    const [customer] = await raw
      .insert(schema.organizations)
      .values({ tenantId: t.id, name: 'Test Importer', nameNormalized: 'test importer', kind: 'customer' })
      .returning({ id: schema.organizations.id });
    const [supplier] = await raw
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Harbor Test Line',
        nameNormalized: 'harbor test line',
        kind: 'partner_agent',
        roles: ['partner_agent'],
        country: 'AE',
        tags: ['carrier'],
        emails: ['rates@harbortest.example', 'desk@harbortest.example', 'past@harbortest.example'],
        emailDomains: ['harbortest.example'],
      })
      .returning({ id: schema.organizations.id });
    const contact = async (values: Partial<typeof schema.contacts.$inferInsert>) =>
      (
        await raw
          .insert(schema.contacts)
          .values({ tenantId: t.id, organizationId: supplier!.id, name: 'x', ...values })
          .returning({ id: schema.contacts.id })
      )[0]!.id;
    const mailboxContact = await contact({
      name: 'Harbor Test Line',
      email: 'rates@harbortest.example',
      isPrimary: true,
      addedBy: 'migration',
    });
    const deskContact = await contact({
      name: 'Omar Desk',
      email: 'desk@harbortest.example',
      roleTitle: 'Import desk',
      coverage: { modes: ['sea_fcl'], legs: ['main'], lanes: [], cargo: [] },
      addedBy: 'person',
    });
    const suggested = await contact({
      name: 'Past Sender',
      email: 'past@harbortest.example',
      active: false,
      suggestedCoverage: {
        modes: ['sea_fcl'],
        legs: ['main'],
        lanes: [{ side: 'origin', level: 'port', code: 'CNSHA' }],
        cargo: [],
      },
      addedBy: 'rate_memory',
    });
    // A batch waiting for approval: the line asked through its mailbox.
    const plan = planLegs({
      mode: 'sea_fcl',
      direction: 'import',
      incoterm: null,
      serviceScope: 'port_to_port',
      originCountry: 'CN',
      destinationCountry: 'AE',
      homeCountry: 'AE',
      ownTariff: [],
    });
    const [quote] = await raw
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-7101',
        customerId: customer!.id,
        status: 'needs_rates',
        mode: 'sea_fcl',
        direction: 'import',
        originCode: 'CNSHA',
        originName: 'Shanghai',
        destinationCode: 'AEJEA',
        destinationName: 'Jebel Ali',
        currency: 'AED',
      })
      .returning({ id: schema.quotes.id });
    const [request] = await raw
      .insert(schema.rateRequests)
      .values({
        tenantId: t.id,
        ref: 'RR-7101',
        quoteId: quote!.id,
        status: 'drafted',
        lane: { mode: 'sea_fcl', origin: 'Shanghai', destination: 'Jebel Ali' },
        cargo: {},
        legs: plan as unknown as Record<string, unknown>,
      })
      .returning({ id: schema.rateRequests.id });
    const routing = {
      kind: 'matched',
      picks: [
        {
          id: mailboxContact,
          name: 'Harbor Test Line',
          email: 'rates@harbortest.example',
          reason: 'No tags: covers every leg · priority 1',
        },
      ],
      note: null,
    };
    await raw.insert(schema.rateRequestRecipients).values({
      tenantId: t.id,
      rateRequestId: request!.id,
      partnerId: supplier!.id,
      leg: 'main',
      contactId: mailboxContact,
      routing,
      reason: 'Shipping line, not asked on this lane before',
    });
    const payload = {
      rateRequestId: request!.id,
      requests: [
        {
          partnerOrganizationId: supplier!.id,
          message: {
            channel: 'email',
            fromMailboxId: null,
            to: [{ email: 'rates@harbortest.example', name: 'Harbor Test Line', contactId: mailboxContact }],
            cc: [],
            subject: '[RR-7101] Rate request: Shanghai to Jebel Ali',
            body: 'Dear Harbor Test Line team,\n\nPlease quote 1 x 40HC.\n\nSara',
            language: 'en',
          },
        },
      ],
    };
    const [approval] = await raw
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'procurement_officer',
        kind: 'send_rate_requests',
        title: 'Ask 1 supplier for rates: Shanghai → Jebel Ali',
        summary: 'Q-7101',
        status: 'pending',
        payload,
        originalPayload: payload,
        evidence: { legOf: { [supplier!.id]: 'main' } },
        subjectType: 'rate_request',
        subjectId: request!.id,
        idempotencyKey: `send_rate_requests:${request!.id}`,
        traceId: newTraceId(),
      })
      .returning({ id: schema.approvals.id });
    own = {
      owner: owner.email,
      supplier: supplier!.id,
      quoteId: quote!.id,
      approvalId: approval!.id,
      rateRequestId: request!.id,
      mailboxContact,
      deskContact,
      suggested,
    };
  });
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    const project = width === 1440 ? 'desktop' : 'mobile';

    test(`a supplier's contacts by leg and the routing preview at ${width} in ${scheme}`, async ({
      page,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name !== project, 'the other project covers it');
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      const preview =
        '?from=Jebel%20Ali&to=Dammam&mode=sea_lcl&scope=door_to_door&incoterm=DAP&cargo=general';
      await signedIn(page, DEMO.khalid, `/app/suppliers/${demo.tidewell}${preview}`);
      const m = main(page);
      await expect(m.getByText('Shipping line · UAE · 3 contacts.')).toBeVisible();
      const mainLeg = m.getByRole('list', { name: 'Contacts: Main leg' });
      await expect(mainLeg.getByRole('listitem')).toHaveCount(3);
      const rashid = mainLeg.getByRole('listitem').filter({ hasText: 'Rashid Al Marri' });
      await expect(rashid).toContainText('Default');
      await expect(rashid).toContainText('Jebel Ali export desk');
      await expect(rashid).toContainText('From Jebel Ali');
      await expect(mainLeg.getByRole('listitem').filter({ hasText: 'Omar Siddiqui' })).toContainText(
        'Reefer',
      );

      // The preview: an LCL export door to door to Dammam, DAP.
      const result =
        width === 1440
          ? m.getByRole('table', { name: 'Routing preview: Jebel Ali → Dammam' })
          : m.getByRole('list', { name: 'Routing preview: Jebel Ali → Dammam' });
      const row = (leg: string) =>
        result.getByRole(width === 1440 ? 'row' : 'listitem').filter({ hasText: leg });
      await expect(row('Main freight')).toContainText('Rashid Al Marri');
      await expect(row('Main freight')).toContainText(
        'Sea LCL · Main leg · Jebel Ali · General cargo · priority 1',
      );
      // Not this line's work: said so, and its default is the fallback.
      await expect(row('Destination delivery')).toContainText('not usually asked for this leg');
      await expect(row('Destination delivery')).toContainText('Fallback');
      await noSideScroll(page);
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}b271-supplier-contacts-${width}.png`, fullPage: true });
    });

    test(`Q-1170: three legs, three contacts, each with its reason at ${width} in ${scheme}`, async ({
      page,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name !== project, 'the other project covers it');
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, DEMO.khalid, `/app/quotes/${demo.q1170}`);
      const m = main(page);
      const legs =
        width === 1440
          ? m.getByRole('table', { name: 'Legs and contacts' })
          : m.getByRole('list', { name: 'Legs and contacts' });
      const entries = legs.getByRole(width === 1440 ? 'row' : 'listitem');
      const entry = (who: string) => entries.filter({ hasText: who });
      await expect(entry('Anil Deshmukh')).toContainText('Origin pickup and export customs');
      await expect(entry('Anil Deshmukh')).toContainText(
        'Origin pickup + Origin customs · India · priority 1',
      );
      await expect(entry('Anil Deshmukh')).toContainText('Rate received');
      await expect(entry('Anil Deshmukh')).toContainText('USD 420');
      await expect(entry('Priya Nair')).toContainText('Tidewell Line Agencies');
      await expect(entry('Priya Nair')).toContainText(
        'Sea LCL · Main leg · Jebel Ali · General cargo · priority 1',
      );
      await expect(entry('Priya Nair')).toContainText('Awaiting, followed up');
      await expect(entry('Sameer Khan')).toContainText('Destination delivery · UAE · priority 1');
      await expect(entry('Sameer Khan')).toContainText('Rimal Overland Transport');
      // Clearance is the company's own tariff: in its place, not asked.
      await expect(entry('Your own tariff')).toContainText('Import customs clearance in Dubai');
      await expect(entry('Your own tariff')).toContainText('AED 350');
      // The job total says which legs still have no price.
      await expect(m.getByText('No price yet', { exact: true }).first()).toBeVisible();
      await expect(m.getByText(/^Still missing: .*main freight/).first()).toBeVisible();
      await noSideScroll(page);
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}b271-legs-and-contacts-${width}.png`, fullPage: true });
    });
  }
}

test.describe('changing a supplier’s contacts', () => {
  test.describe.configure({ mode: 'serial' });

  test('add a tagged contact, make it the default, deactivate one, ask the top 2', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one width is enough for the changes');
    await signedIn(page, own.owner, `/app/suppliers/${own.supplier}`, password);
    const m = main(page);
    await m.getByRole('link', { name: 'Add a contact' }).click();
    const form = m.getByRole('form', { name: 'Add a contact' });
    await form.getByLabel('Name').fill('Lina Export');
    await form.getByLabel('Email').fill('lina@harbortest.example');
    await form.getByLabel('Lanes').fill('from Atlantis');
    await form.getByRole('checkbox', { name: 'Main leg' }).check();
    await form.getByRole('checkbox', { name: 'Sea FCL' }).check();
    await form.getByRole('button', { name: 'Add the contact' }).click();
    // A place Marsa does not know is refused, and the form keeps what was typed.
    await expect(form.getByText('Not a port, airport, city, country or region: from Atlantis')).toBeVisible();
    await expect(form.getByLabel('Name')).toHaveValue('Lina Export');
    await form.getByLabel('Lanes').fill('from AEJEA');
    await form.getByRole('button', { name: 'Add the contact' }).click();
    await expect(form.getByText('Added. The next rate request can go to them.')).toBeVisible();
    await page.goto(`/app/suppliers/${own.supplier}`);
    const mainLeg = m.getByRole('list', { name: 'Contacts: Main leg' });
    await expect(mainLeg.getByRole('listitem').filter({ hasText: 'Lina Export' })).toContainText(
      'From Jebel Ali',
    );

    // The same address again is refused.
    await m.getByRole('link', { name: 'Add a contact' }).click();
    await form.getByLabel('Name').fill('Lina Again');
    await form.getByLabel('Email').fill('LINA@harbortest.example');
    await form.getByRole('button', { name: 'Add the contact' }).click();
    await expect(form.getByText('Another contact of this supplier has this email')).toBeVisible();

    await page.goto(`/app/suppliers/${own.supplier}`);
    await m.getByRole('button', { name: 'Make default (Lina Export)' }).first().click();
    await expect(mainLeg.getByRole('listitem').filter({ hasText: 'Lina Export' })).toContainText('Default');

    await m.getByRole('button', { name: 'Deactivate (Harbor Test Line)' }).first().click();
    await confirmDialog(page, 'Deactivate');
    await expect(m.getByRole('list', { name: 'Inactive contacts' })).toContainText('Harbor Test Line');

    const perLeg = m.getByLabel('Ask for each leg');
    await perLeg.selectOption('2');
    await m.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(m.getByText('Saved.').first()).toBeVisible();
    const flags = await withDb((db) =>
      rawDb(db)
        .select({ flags: schema.organizations.flags })
        .from(schema.organizations)
        .where(eq(schema.organizations.id, own.supplier)),
    );
    expect(flags[0]!.flags).toMatchObject({ contactsPerLeg: 2 });
  });

  test('a suggestion from past emails, confirmed', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one width is enough for the changes');
    await signedIn(page, own.owner, `/app/suppliers/${own.supplier}`, password);
    const m = main(page);
    const suggestions = m.getByRole('list', { name: 'Suggested contacts' });
    await expect(suggestions).toContainText('Past Sender');
    await expect(suggestions).toContainText('From Shanghai');
    await m.getByRole('button', { name: 'Confirm (Past Sender)' }).first().click();
    await expect(m.getByRole('list', { name: 'Contacts: Main leg' })).toContainText('Past Sender');
    await expect(m.getByRole('list', { name: 'Suggested contacts' })).toHaveCount(0);
  });

  test('change the contact of a waiting batch: drafted again for them, nothing sent', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one width is enough for the changes');
    test.setTimeout(90_000);
    await signedIn(page, own.owner, `/app/quotes/${own.quoteId}`, password);
    const m = main(page);
    const table = m.getByRole('table', { name: 'Legs and contacts' });
    const row = table.getByRole('row').filter({ hasText: 'Harbor Test Line' });
    await expect(row).toContainText('Planned');
    await row.getByRole('combobox').selectOption({ label: 'Omar Desk · desk@harbortest.example' });
    await row.getByRole('button', { name: 'Change contact' }).click();
    await expect(row.getByText('The Procurement Officer is drafting it again for them.')).toBeVisible();
    await expect
      .poll(
        async () => {
          const [a] = await withDb((db) =>
            rawDb(db)
              .select({ payload: schema.approvals.payload, status: schema.approvals.status })
              .from(schema.approvals)
              .where(eq(schema.approvals.id, own.approvalId)),
          );
          const requests = (a!.payload as { requests: Array<{ message: { to: Array<{ email: string }> } }> })
            .requests;
          return [a!.status, requests[0]!.message.to.map((t) => t.email).join(',')];
        },
        { timeout: 60_000 },
      )
      .toEqual(['pending', 'desk@harbortest.example']);
    await page.reload();
    await expect(table.getByRole('row').filter({ hasText: 'Omar Desk' })).toContainText('Picked by');
    // Still waiting for approval: nothing went out.
    const sent = await withDb((db) =>
      rawDb(db)
        .select({ id: schema.outboundMessages.id })
        .from(schema.outboundMessages)
        .where(eq(schema.outboundMessages.approvalId, own.approvalId)),
    );
    expect(sent).toEqual([]);
  });
});
