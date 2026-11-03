import AxeBuilder from '@axe-core/playwright';
import { DEFAULT_RULES } from '@marsa/core/rules';
import { newTraceId } from '@marsa/core/trace';
import { approvalsRepo, forTenant, systemContext } from '@marsa/db';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { animationsSettled, DEMO, signedIn, uniqueEmail } from './helpers';

// M4 gate (11-milestones): approve → the message reaches the demo outbox; edit → a memory item; reject →
// the reason is stored; a double click sends once; the manager limit holds on the server. Plus the
// designed Q-1194 detail (09 §1.5) at 1440 and 390.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;
const main = (page: Page) => page.locator('main:visible');

/** A company of its own (decisions never touch the canonical demo data), with a demo mailbox. */
async function company() {
  return withDb(async (db) => {
    const t = await createTestTenant(db, { isDemo: true });
    const password = 'decide-password-123';
    const owner = await createTestUser(db, t.id, {
      role: 'owner',
      email: uniqueEmail('owner'),
      password,
      name: 'Olivia Owner',
    });
    const staff = await createTestUser(db, t.id, {
      role: 'staff',
      email: uniqueEmail('staff'),
      password,
      name: 'Sami Staff',
      department: 'sales',
    });
    await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' });
    await rawDb(db)
      .insert(schema.tenantCrew)
      .values([
        { tenantId: t.id, roleKey: 'pricing_officer', enabled: true, mode: 'normal' },
        { tenantId: t.id, roleKey: 'operations_coordinator', enabled: true, mode: 'normal' },
      ])
      .onConflictDoNothing();
    const [quote] = await rawDb(db)
      .insert(schema.quotes)
      .values({ tenantId: t.id, number: `Q-${newTraceId().slice(-5)}`, sourceChannel: 'email' })
      .returning({ id: schema.quotes.id });
    const create = async (
      title: string,
      amountMinor: number | null = 100_000,
      kind: 'send_quote' | 'send_email' = 'send_email',
    ) =>
      withDb(
        async (db2) =>
          (
            await approvalsRepo.createApproval(
              forTenant(db2, systemContext(t.id, newTraceId(), 'pricing_officer')),
              {
                crewRoleKey: kind === 'send_quote' ? 'pricing_officer' : 'operations_coordinator',
                kind,
                title,
                summary: 'Bluewave Textiles · KCS-90001',
                payload: {
                  ...(kind === 'send_quote' ? { quoteId: quote!.id } : {}),
                  message: {
                    channel: 'email',
                    to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
                    subject: `About ${title}`,
                    body: 'Hi Sana, could you send the packing list today?',
                  },
                },
                amountMinor: kind === 'send_quote' ? amountMinor : null,
                currency: 'AED',
                idempotencyKey: newTraceId(),
              },
              { rules: DEFAULT_RULES, now: new Date() },
            )
          ).id,
      );
    /** An open failed check on the company's quote ("Approve anyway?", 02 §2.5.2). */
    const failCheck = (message: string) =>
      withDb((db2) =>
        rawDb(db2).insert(schema.checks).values({
          tenantId: t.id,
          kind: 'margin_floor',
          subjectType: 'quote',
          subjectId: quote!.id,
          result: 'fail',
          severity: 'warn',
          message,
        }),
      );
    return { tenantId: t.id, owner, staff, password, create, failCheck };
  });
}

const outbound = (approvalId: string) =>
  withDb((db) =>
    rawDb(db)
      .select()
      .from(schema.outboundMessages)
      .where(eq(schema.outboundMessages.approvalId, approvalId)),
  );

test.describe('Approval Q-1194 as designed (09 §1.5)', () => {
  test('the queue and the quote detail show the canonical values', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/approvals');
    const m = main(page);
    if (isMobile(page)) {
      await expect(m).toContainText("Nothing leaves Marsa without a person's approval.");
      await expect(m.getByRole('link', { name: /Quote ready: Air DXB → FRA/ })).toBeVisible();
      await m.getByRole('link', { name: /Quote ready: Air DXB → FRA/ }).click();
      await expect(page.getByText('1 of 7', { exact: true })).toBeVisible();
      await expect(
        page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Approve & send' }),
      ).toBeVisible();
    } else {
      await expect(m.getByRole('heading', { level: 1 })).toHaveText('Approvals');
      const filter = m.getByRole('navigation', { name: 'Filter by team' });
      await expect(filter).toContainText('All 7');
      await expect(filter).toContainText('Sales 3');
      await expect(filter).toContainText('Operations 2');
      await expect(filter).toContainText('Finance 2');
      await expect(m.getByRole('region', { name: 'Queue' }).getByRole('link')).toHaveCount(7);
    }
    await expect(m.getByRole('heading', { name: 'Air freight, Dubai → Frankfurt' })).toBeVisible();
    await expect(m).toContainText('480 kg');
    const breakdown = m.getByRole('region', { name: 'Price breakdown' });
    // Both options' figures are on the page; the option switch shows one at a time.
    for (const value of ['4,416', '3,648', '5,870', '5,102', '6,692', '5,816', '822', '714'])
      await expect(breakdown).toContainText(value);
    // The recommended option opens first, and says so (02 §2.5.2).
    await expect(breakdown).toContainText('Recommended · customer usually picks cheapest');
    if (isMobile(page)) {
      // The recommended option opens first.
      await expect(breakdown).toContainText(
        /Cost (5,870 · margin 822|5,102 · margin 714) \(14%\) · Air rate sheet Oct v3/,
      );
    } else {
      await expect(breakdown).toContainText('margin rule 14%');
      // The recommended option opens first; the line names the other option's price.
      await expect(breakdown).toContainText(
        /From Air rate sheet Oct v3 · valid to 31 Oct · Option (A is AED 6,692|B is AED 5,816)/,
      );
    }
    const phrases = ['DXB to Frankfurt', '3 pallets', '120x80x100 cm', '420 kg', 'spare parts', 'Thursday'];
    if (isMobile(page)) {
      const request = m.getByRole('region', { name: 'Original request' });
      await expect(request.locator('mark')).toHaveText(phrases);
      await expect(m.getByRole('region', { name: 'Checks' }).locator('.chk')).toHaveCount(4);
      const draft = m.getByRole('region', { name: 'Draft', exact: true });
      await expect(draft).toContainText('English · sends from quotes@kanzaracargo.ae');
      await expect(draft).toContainText('Option B, via Doha, 2 days transit: AED 5,816 all-in');
    } else {
      // FEATURES-WOW §8: the draft beside the sources its numbers came from, each phrase quoted.
      const board = m.getByRole('region', { name: 'Draft and where its numbers came from' });
      await expect(board).toContainText('Option B, via Doha, 2 days transit: AED 5,816 all-in');
      const request = board.getByRole('region', { name: 'Original request · Hassan Al Majid' });
      for (const phrase of phrases) await expect(request).toContainText(`“${phrase}”`);
      await expect(board.getByRole('region', { name: 'Air rates, October v3' })).toContainText(
        'AED 13.90 / kg',
      );
      await expect(board.locator('.ev-cks li')).toHaveCount(4);
      await expect(board).toContainText('7 of 8');
    }
    const customer = m.getByRole('region', { name: /Al Majid Trading$/ }).first();
    await expect(customer).toContainText('31');
    await expect(customer).toContainText('12 (39%)');
    await expect(customer).toContainText(/Cheapest option|cheapest option/);
  });

  test('has no serious accessibility issues', async ({ page }) => {
    await signedIn(page, DEMO.faisal, '/app/approvals');
    await expect(main(page)).toContainText(
      isMobile(page) ? 'Quote ready: Air DXB → FRA' : 'Air freight, Dubai → Frankfurt',
    );
    // The evidence board plays through its traces: hovering a number stops it; check a settled frame.
    if (!isMobile(page)) await main(page).locator('.ev-mark').first().hover();
    await animationsSettled(page);
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('keyboard: j moves to the next approval, r opens the reject reasons', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop shortcuts');
    await signedIn(page, DEMO.faisal, '/app/approvals');
    await expect(main(page).getByRole('heading', { name: 'Air freight, Dubai → Frankfurt' })).toBeVisible();
    await page.locator('body[data-approval-keys="ready"]').waitFor();
    await page.keyboard.press('j');
    await expect(main(page).getByRole('heading', { name: 'Weight mismatch on draft B/L' })).toBeVisible();
    await page.locator('body[data-approval-keys="ready"]').waitFor();
    await page.keyboard.press('r');
    await expect(page.getByRole('dialog', { name: 'Reject this draft' })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test.describe('Decisions (M4 gate)', () => {
  test('approve sends through the demo outbox once, even on a double click', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Ask Bluewave for the packing list');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    // A misclick is caught: the confirmation opens with focus on Cancel, and cancelling sends nothing.
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    const confirm = page.getByRole('dialog', { name: 'Approve & send?' });
    await expect(confirm).toContainText('The email goes to sana@bluewave-logistics.in');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    expect(await outbound(id)).toEqual([]);
    // A double click on the confirmation sends once.
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    await page
      .getByRole('dialog', { name: 'Approve & send?' })
      .getByRole('button', { name: 'Approve & send' })
      .dblclick();
    // After deciding, the queue moves on; the approval itself then shows what happened.
    await expect(page).not.toHaveURL(new RegExp(id));
    await page.goto(`/app/approvals/${id}`);
    await expect(main(page).getByText(/^Sent \d\d:\d\d$/)).toBeVisible({ timeout: 20_000 });
    const rows = await outbound(id);
    expect(rows.filter((r) => r.status === 'sent').map((r) => r.adapter)).toEqual(['email/demo']);
    const [message] = await withDb((db) =>
      rawDb(db).select().from(schema.messages).where(eq(schema.messages.id, rows[0]!.messageId!)),
    );
    expect(message).toMatchObject({
      direction: 'outbound',
      to: ['sana@bluewave-logistics.in'],
      subject: 'About Ask Bluewave for the packing list',
    });
  });

  test('edit then approve sends the edited text and remembers the edit', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Chase the packing list');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    const m = main(page);
    await m.getByRole('button', { name: 'Edit draft' }).click();
    // The editor opens in view, the cursor in the message, with its own Done editing under the text (UI16).
    await expect(m.getByLabel('Message')).toBeFocused();
    await expect(m.getByLabel('Message')).toBeInViewport();
    await m.getByLabel('Message').fill('Hi Sana, please send the signed packing list before noon.');
    await m.getByRole('region', { name: 'Draft' }).getByRole('button', { name: 'Done editing' }).click();
    await m.getByRole('button', { name: 'Approve edited & send' }).click();
    await page
      .getByRole('dialog', { name: 'Approve edited & send?' })
      .getByRole('button', { name: 'Approve edited & send' })
      .click();
    await expect(page).not.toHaveURL(new RegExp(id));
    await expect
      .poll(async () => (await outbound(id)).filter((r) => r.status === 'sent').length, { timeout: 20_000 })
      .toBe(1);
    const memory = await withDb((db) =>
      rawDb(db).select().from(schema.memoryItems).where(eq(schema.memoryItems.sourceApprovalId, id)),
    );
    expect(memory).toHaveLength(1);
    expect((memory[0]!.after as { message: { body: string } }).message.body).toBe(
      'Hi Sana, please send the signed packing list before noon.',
    );
    const [sent] = await withDb((db) =>
      rawDb(db)
        .select({ body: schema.messages.bodyText })
        .from(schema.messages)
        .where(and(eq(schema.messages.tenantId, c.tenantId), eq(schema.messages.direction, 'outbound'))),
    );
    expect(sent!.body).toBe('Hi Sana, please send the signed packing list before noon.');
  });

  test('reject needs a reason, and "Other" needs a note', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Remind Bluewave');
    await signedIn(page, c.owner.email, `/app/approvals/${id}`, c.password);
    await main(page).getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject this draft' });
    await dialog.getByLabel('Other').check();
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Say why in a few words.');
    await dialog.getByLabel('Note').fill('Already called them');
    await dialog.getByRole('button', { name: 'Reject' }).click();
    await expect(page).not.toHaveURL(new RegExp(id));
    const [a] = await withDb((db) =>
      rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.id, id)),
    );
    expect(a).toMatchObject({ status: 'rejected', decisionNote: 'other: Already called them' });
    expect(await outbound(id)).toEqual([]);
  });

  test('staff cannot approve above their limit: the item is locked and the server refuses', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const id = await c.create('Quote above the staff limit', 6_000_000, 'send_quote');
    await signedIn(page, c.staff.email, '/app/approvals', c.password);
    const queue = main(page).getByRole('region', { name: 'Queue' });
    await expect(queue).toContainText('Needs a manager');
    const approve = main(page).getByRole('button', { name: 'Approve & send' });
    await expect(approve).toHaveAttribute('aria-disabled', 'true');
    await approve.click({ force: true });
    const [a] = await withDb((db) =>
      rawDb(db).select().from(schema.approvals).where(eq(schema.approvals.id, id)),
    );
    expect(a!.status).toBe('pending');
  });
});

test.describe('Review fixes (M4)', () => {
  test('a chase that can no longer be approved is refused on the shipment page, with a way to the decision', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    const ref = `SD-${newTraceId().slice(-4).toUpperCase()}`;
    const id = await withDb(async (db) => {
      const [shipment] = await rawDb(db)
        .insert(schema.shipments)
        .values({
          tenantId: c.tenantId,
          ref,
          mode: 'sea_fcl',
          direction: 'import',
          stage: 'documents_pending',
          originName: 'Ningbo',
          destinationName: 'Jebel Ali',
        })
        .returning({ id: schema.shipments.id });
      const [requirement] = await rawDb(db)
        .insert(schema.documentRequirements)
        .values({
          tenantId: c.tenantId,
          shipmentId: shipment!.id,
          docType: 'packing_list',
          label: 'Packing list',
          requiredForStage: 'customs',
          status: 'missing',
        })
        .returning({ id: schema.documentRequirements.id });
      const created = await approvalsRepo.createApproval(
        forTenant(db, systemContext(c.tenantId, newTraceId(), 'operations_coordinator')),
        {
          crewRoleKey: 'operations_coordinator',
          kind: 'send_chase',
          title: `Chase the packing list for ${ref}`,
          summary: `Bluewave Textiles · ${ref}`,
          shipmentId: shipment!.id,
          payload: {
            requirementId: requirement!.id,
            message: {
              channel: 'email',
              to: [{ email: 'sana@bluewave-logistics.in', name: 'Sana Iyer' }],
              subject: `Packing list for ${ref}`,
              body: 'Hi Sana, could you send the packing list today?',
            },
          },
          idempotencyKey: newTraceId(),
        },
        { rules: DEFAULT_RULES, now: new Date() },
      );
      return created.id;
    });
    await signedIn(page, c.owner.email, `/app/shipments/${ref}`, c.password);
    const next = main(page).getByRole('region', { name: 'Next step' });
    await expect(next).toContainText('Hi Sana, could you send the packing list today?');
    // It expires while the page is open (still pending until the worker's sweep).
    await withDb((db) =>
      rawDb(db)
        .update(schema.approvals)
        .set({ expiresAt: new Date('2000-01-01T00:00:00Z') })
        .where(eq(schema.approvals.id, id)),
    );
    await next.getByRole('button', { name: 'Approve & send chase' }).click();
    await page
      .getByRole('dialog', { name: 'Approve & send chase?' })
      .getByRole('button', { name: 'Approve & send chase' })
      .click();
    await expect(next.getByRole('alert')).toHaveText('This approval has expired.');
    await expect(next.getByRole('link', { name: 'Open to decide' })).toHaveAttribute(
      'href',
      `/app/approvals/${id}`,
    );
    expect(await outbound(id)).toEqual([]);
  });

  test('a failed check asks "Approve anyway?" before sending, from Home to the decision', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    await c.failCheck('Below the 10% minimum margin');
    const id = await c.create('Quote with a thin margin', 100_000, 'send_quote');
    await signedIn(page, c.owner.email, '/app', c.password);
    // The company's only approval: Home's Decide door, then the decision in the queue.
    await main(page)
      .getByRole('link', { name: /^Decide/ })
      .click();
    await page.waitForURL('**/app/approvals');
    await main(page)
      .getByRole('link', { name: /Quote with a thin margin/ })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(id));
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve anyway?' });
    await expect(dialog).toContainText('Below the 10% minimum margin');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(await outbound(id)).toEqual([]);
    await main(page).getByRole('button', { name: 'Approve & send' }).click();
    await dialog.getByRole('button', { name: 'Approve anyway' }).click();
    await expect(page).not.toHaveURL(new RegExp(id));
    await expect
      .poll(async () => (await outbound(id)).filter((r) => r.status === 'sent').length, { timeout: 20_000 })
      .toBe(1);
  });
});
