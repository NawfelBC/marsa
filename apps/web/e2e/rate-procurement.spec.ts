import AxeBuilder from '@axe-core/playwright';
import { planLegs, type Offer } from '@marsa/core/freight';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { compareRequest } from '@marsa/crew';
import { forTenant, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// Rate procurement on screen (M15, B251–B262), in a company of its own: a DG export priced leg by leg
// (our own export customs, sea freight from a line and an NVOCC, delivery from an agent), the batch of
// requests waiting for approval, the supplier scorecard and the procurement settings, at 1440 and 390 in
// both themes. The offers are stored as the Procurement Officer stores them and compared by its own code.

const main = (page: Page) => page.locator('main:visible');
const SCREENSHOTS = new URL('../../../docs/screenshots/', import.meta.url).pathname;
const password = 'procurement-password-123';

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const stated = <T>(value: T | null, source: string | null = null) => ({ value, source });
const offer = (over: Partial<Offer>): Offer => ({
  lines: [],
  currency: 'USD',
  validUntil: stated('2026-11-20', 'Validity: until 20 November 2026'),
  transitDays: stated(24, 'transit 24 days'),
  via: { value: 'Salalah', source: 'via Salalah', code: null },
  truckingLeg: stated(null),
  freeDays: stated(14, '14 days combined'),
  localChargesIncluded: false,
  conditions: [],
  exclusions: [],
  ...over,
});

let ctx: { owner: string; quoteId: string; approvalId: string; tenantId: string };

test.beforeAll(async () => {
  ctx = await withDb(async (db) => {
    const t = await createTestTenant(db, { name: 'Leg Test Freight' });
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values([
        { tenantId: t.id, roleKey: 'procurement_officer', enabled: true, mode: 'normal' },
        { tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' },
      ]);
    const org = async (name: string, kind: 'customer' | 'partner_agent', country: string, tags: string[]) =>
      (
        await rawDb(db)
          .insert(schema.organizations)
          .values({
            tenantId: t.id,
            name,
            nameNormalized: name.toLowerCase(),
            kind,
            roles: [kind],
            country,
            tags,
            emails: [`rates@${name.toLowerCase().replace(/[^a-z]+/g, '')}.example`],
          })
          .returning({ id: schema.organizations.id })
      )[0]!.id;
    const customer = await org('Arabian Building Supplies', 'customer', 'AE', []);
    const meridian = await org('Meridian Container Line', 'partner_agent', 'AE', ['carrier']);
    const coral = await org('Coral Bay Logistics', 'partner_agent', 'AE', ['nvocc']);
    const hanse = await org('Hanse Forwarding GmbH', 'partner_agent', 'DE', ['europe']);
    const own = [
      {
        leg: 'origin' as const,
        modes: ['sea_fcl' as const],
        label: 'Export customs and trucking to Jebel Ali',
        amountMinor: 65_000,
        currency: 'AED',
        basis: 'per_container' as const,
        vatCategory: 'zero' as const,
      },
    ];
    const plan = planLegs({
      mode: 'sea_fcl',
      direction: 'export',
      incoterm: 'DAP',
      serviceScope: 'port_to_door',
      originCountry: 'AE',
      destinationCountry: 'NL',
      homeCountry: 'AE',
      ownTariff: own,
    });
    const [quote] = await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-7001',
        customerId: customer,
        status: 'needs_rates',
        mode: 'sea_fcl',
        direction: 'export',
        originCode: 'AEJEA',
        originName: 'Jebel Ali',
        destinationCode: 'NLRTM',
        destinationName: 'Rotterdam',
        currency: 'AED',
        cargo: {
          containers: [{ type: "20'", count: 2, unit: 'per_20' }],
          grossWeightKg: 34_800,
          readyDate: '2026-11-02',
          incoterm: 'DAP',
          serviceScope: 'port_to_door',
          isHazardous: true,
          dg: { unNumber: 'UN1263', dgClass: '3', packingGroup: 'III' },
        },
      })
      .returning({ id: schema.quotes.id });
    const sentAt = new Date('2026-10-27T05:00:00Z');
    const [request] = await rawDb(db)
      .insert(schema.rateRequests)
      .values({
        tenantId: t.id,
        ref: 'RR-7001',
        quoteId: quote!.id,
        status: 'partially_answered',
        lane: {
          mode: 'sea_fcl',
          originCode: 'AEJEA',
          destinationCode: 'NLRTM',
          origin: 'Jebel Ali',
          destination: 'Rotterdam',
          sentAt: sentAt.toISOString(),
        },
        cargo: { containers: [{ type: "20'", count: 2 }] },
        deadlineAt: new Date('2026-10-27T09:00:00Z'),
        legs: plan as unknown as Record<string, unknown>,
      })
      .returning({ id: schema.rateRequests.id });
    const recipients: Array<[string, string, string]> = [
      [meridian, 'main', 'Quoted Jebel Ali → Rotterdam sea 4 times, usually replies in 3 h'],
      [coral, 'main', 'Quoted Jebel Ali → Rotterdam sea 2 times, no reply history yet'],
      [hanse, 'destination_delivery', 'Covers NL, answered 67% of requests'],
    ];
    await rawDb(db)
      .insert(schema.rateRequestRecipients)
      .values(
        recipients.map(([partnerId, leg, reason]) => ({
          tenantId: t.id,
          rateRequestId: request!.id,
          partnerId,
          leg,
          reason,
          status: 'replied' as const,
          repliedAt: new Date('2026-10-27T06:00:00Z'),
        })),
      );
    const line = (
      kind: Offer['lines'][number]['kind'],
      name: string,
      amountMinor: number,
      currency: string,
      basis: Offer['lines'][number]['basis'],
    ) => ({
      kind,
      name,
      amountMinor,
      currency,
      basis,
      source: `${name}: ${currency} ${amountMinor / 100}`,
    });
    const offers: Array<[string, string, Offer]> = [
      [
        meridian,
        'main',
        offer({
          lines: [
            line('freight', 'Ocean freight', 118_000, 'USD', 'per_container'),
            line('surcharge', 'DG surcharge', 24_000, 'USD', 'per_container'),
            line('origin_charge', 'THC Jebel Ali', 84_000, 'AED', 'per_container'),
          ],
        }),
      ],
      [
        coral,
        'main',
        offer({
          lines: [
            line('freight', 'O/F', 109_000, 'USD', 'per_container'),
            line('surcharge', 'War Risk Surcharge', 9_500, 'USD', 'per_container'),
          ],
          transitDays: stated(26, 'Transit 26 days'),
        }),
      ],
      [
        hanse,
        'destination_delivery',
        offer({
          lines: [line('surcharge', 'DG trucking', 42_000, 'USD', 'per_container')],
          freeDays: stated(null),
          transitDays: stated(null),
          via: { value: null, source: null, code: null },
        }),
      ],
    ];
    for (const [partnerId, leg, o] of offers)
      await rawDb(db)
        .insert(schema.rateResponses)
        .values({
          tenantId: t.id,
          rateRequestId: request!.id,
          partnerId,
          leg,
          source: 'simulated',
          offer: o as unknown as Record<string, unknown>,
          currency: o.currency,
          validUntil: o.validUntil.value,
          transitDays: o.transitDays.value,
          createdAt: new Date('2026-10-27T06:00:00Z'),
        });
    const rules = { ...DEFAULT_RULES, procurement: { ...DEFAULT_RULES.procurement, ownTariff: own } };
    await rawDb(db)
      .update(schema.tenants)
      .set({ settings: { procurement: { ownTariff: own } } })
      .where(eq(schema.tenants.id, t.id));
    await compareRequest(
      {
        scope: forTenant(db, systemContext(t.id, newTraceId(), 'procurement_officer')),
        rules,
        now: new Date('2026-10-27T07:00:00Z'),
        timeZone: 'Asia/Dubai',
      },
      request!.id,
    );

    // A second request, drafted and waiting for approval: the batch screen.
    const [quote2] = await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-7002',
        customerId: customer,
        status: 'needs_rates',
        mode: 'sea_fcl',
        originCode: 'AEJEA',
        destinationCode: 'NLRTM',
        currency: 'AED',
      })
      .returning({ id: schema.quotes.id });
    const [request2] = await rawDb(db)
      .insert(schema.rateRequests)
      .values({
        tenantId: t.id,
        ref: 'RR-7002',
        quoteId: quote2!.id,
        status: 'drafted',
        lane: { mode: 'sea_fcl', origin: 'Jebel Ali', destination: 'Rotterdam' },
        legs: plan as unknown as Record<string, unknown>,
      })
      .returning({ id: schema.rateRequests.id });
    const message = (to: string, name: string) => ({
      channel: 'email',
      fromMailboxId: null,
      to: [{ email: to, name, contactId: null }],
      cc: [],
      subject: '[RR-7002] Rate request: Jebel Ali to Rotterdam',
      body: `Dear ${name} team,\n\nPlease quote 2 x 20ft DG, Class 3, UN1263.\n\nSara`,
      language: 'en',
    });
    const [approval] = await rawDb(db)
      .insert(schema.approvals)
      .values({
        tenantId: t.id,
        crewRoleKey: 'procurement_officer',
        kind: 'send_rate_requests',
        title: 'Ask 2 suppliers for rates: Jebel Ali → Rotterdam',
        summary: 'Q-7002 · reply by 14:00 Dubai time today',
        status: 'pending',
        payload: {
          rateRequestId: request2!.id,
          requests: [
            {
              partnerOrganizationId: meridian,
              message: message('rates@meridiancontainerline.example', 'Meridian Container Line'),
            },
            {
              partnerOrganizationId: hanse,
              message: message('rates@hanseforwardinggmbh.example', 'Hanse Forwarding GmbH'),
            },
          ],
        },
        originalPayload: {},
        evidence: {
          reasons: { [meridian]: 'Quoted Jebel Ali → Rotterdam sea 4 times', [hanse]: 'Covers NL' },
          legOf: { [meridian]: 'main', [hanse]: 'destination_delivery' },
        },
        subjectType: 'rate_request',
        subjectId: request2!.id,
        idempotencyKey: `send_rate_requests:${request2!.id}`,
        traceId: newTraceId(),
      })
      .returning({ id: schema.approvals.id });
    await rawDb(db)
      .update(schema.approvals)
      .set({ originalPayload: schema.approvals.payload })
      .where(eq(schema.approvals.id, approval!.id));
    return { owner: owner.email, quoteId: quote!.id, approvalId: approval!.id, tenantId: t.id };
  });
});

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390] as const) {
    test(`supplier rates leg by leg at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, ctx.owner, `/app/quotes/${ctx.quoteId}`, password);
      const rates = main(page).getByRole('region', { name: 'Supplier rates' });
      await expect(rates).toBeVisible();
      await expect(
        rates.getByText(
          'You need: sea freight, delivery at destination. UAE pickup and export customs from your own tariff.',
        ),
      ).toBeVisible();
      await expect(rates.getByText('Your own tariff: AED 650 per container')).toBeVisible();
      await expect(rates.getByText(/^Recommended: Meridian Container Line/)).toBeVisible();
      // Job total: Meridian 2 × (USD 1,180 + 240) + 2 × AED 840 = AED 12,109.90, own 2 × AED 650, Hanse
      // 2 × USD 420 = AED 3,084.90.
      await expect(rates.getByText('AED 16,494.80')).toBeVisible();
      await expect(
        rates.getByText('No local charges stated (THC, documents)').filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(
        rates
          .getByText(/^Disruption surcharge: War Risk Surcharge/)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      await expect(rates.getByText('Simulated reply').filter({ visible: true }).first()).toBeVisible();
      // The supplier's own words for every amount.
      await rates.getByText('The supplier’s words').filter({ visible: true }).first().click();
      await expect(rates.locator('mark').filter({ visible: true }).first()).toBeVisible();
      await expect(
        rates.getByRole('button', { name: 'Use this offer' }).filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(page.locator('body')).not.toHaveCSS('overflow-x', 'scroll');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
        true,
      );
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}m15-supplier-rates-${width}.png`, fullPage: true });
    });

    test(`the batch of rate requests at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, ctx.owner, `/app/approvals/${ctx.approvalId}`, password);
      const batch = main(page).getByRole('region', { name: 'Rate requests' });
      await expect(main(page).getByRole('region', { name: 'Leg plan' })).toBeVisible();
      await expect(batch.getByText('Meridian Container Line', { exact: true })).toBeVisible();
      await expect(batch.getByText('Why: Covers NL')).toBeVisible();
      await expect(main(page).getByRole('button', { name: 'Change the plan' })).toBeVisible();
      await batch.getByRole('checkbox').nth(1).uncheck();
      await expect(
        page.getByRole('button', { name: 'Approve & send 1 of 2' }).filter({ visible: true }).first(),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
        true,
      );
      await axe(page);
      if (scheme === 'light')
        await page.screenshot({ path: `${SCREENSHOTS}m15-rate-batch-${width}.png`, fullPage: true });
    });

    test(`the supplier scorecard at ${width} in ${scheme}`, async ({ page, baseURL }, testInfo) => {
      test.skip(
        testInfo.project.name !== (width === 1440 ? 'desktop' : 'mobile'),
        'the other project covers it',
      );
      await page.context().addCookies([{ name: 'marsa-theme', value: scheme, url: baseURL! }]);
      await signedIn(page, ctx.owner, '/app/suppliers', password);
      await expect(
        main(page).getByText('Meridian Container Line').filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(main(page).getByText(/^Not asked yet:/)).toHaveCount(0);
      if (width === 1440) {
        // The title starts where the line under it does (no second page padding on a padded page).
        const left = async (l: Locator) => (await l.boundingBox())!.x;
        const title = main(page).getByRole('heading', { level: 1 });
        expect(await left(title)).toBeCloseTo(await left(main(page).locator('p.meta').first()), 0);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(
        true,
      );
      await axe(page);
    });
  }
}

test('how suppliers are asked: the owner saves the follow-up hours', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one width is enough for a save');
  await signedIn(page, ctx.owner, '/app/settings/partners', password);
  const form = main(page).getByRole('form', { name: 'How suppliers are asked' });
  await form.getByLabel('Follow up after (working hours)').fill('6');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('Saved. The next request uses it.')).toBeVisible();
  const settings = await withDb((db) =>
    rawDb(db)
      .select({ s: schema.tenants.settings })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, ctx.tenantId)),
  );
  expect(
    (settings[0]!.s as { procurement: { followUpAfterBusinessHours: number } }).procurement
      .followUpAfterBusinessHours,
  ).toBe(6);
  // Only co-pilot is available.
  await expect(form.getByRole('radio', { name: /Autonomous/ })).toBeDisabled();
});
