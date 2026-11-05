import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { newTraceId } from '@marsa/core/trace';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { graphClientState } from '@marsa/integrations';
import { and, eq, sql } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { E2E_AUTH_SECRET } from './env';
import { confirmDialog, DEMO, signedIn, uniqueEmail } from './helpers';

// M5: the Graph webhook (validation, client state, one sync per burst), the Microsoft connect callback,
// and Settings › Connections at 1440 and 390.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

const main = (page: Page) => page.locator('main:visible');

/** A company with Microsoft 365 connected and one subscribed mailbox. */
async function company() {
  return withDb(async (db) => {
    const t = await createTestTenant(db);
    const password = 'connect-password-123';
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({
        tenantId: t.id,
        kind: 'outlook',
        status: 'connected',
        displayName: 'Microsoft 365',
        config: { directoryId: randomUUID(), verifiedDomains: ['company.test'] },
      })
      .returning({ id: schema.connections.id });
    const subscriptionId = `sub-${newTraceId()}`;
    const [box] = await rawDb(db)
      .insert(schema.mailboxes)
      .values({
        tenantId: t.id,
        connectionId: conn!.id,
        address: `quotes-${newTraceId().slice(-6).toLowerCase()}@company.test`,
        purpose: 'quotes',
        subscriptionId,
      })
      .returning({ id: schema.mailboxes.id, address: schema.mailboxes.address });
    return { tenantId: t.id, owner, password, mailboxId: box!.id, address: box!.address, subscriptionId };
  });
}

const syncJobs = (mailboxId: string) =>
  withDb(async (db) => {
    const rows = await rawDb(db).execute<{ n: number }>(
      // Only syncs queued by the webhook (they carry the notification), not the 2-minute cron's.
      sql`select count(*)::int as n from pgboss.job where name = 'mail.sync' and data->>'mailboxId' = ${mailboxId} and data ? 'notification'`,
    );
    return Number(rows.rows?.[0]?.n ?? (rows as unknown as Array<{ n: number }>)[0]?.n ?? 0);
  });

test.describe('Graph webhook (M5)', () => {
  test('answers the subscription validation with the token as plain text', async ({ request }, info) => {
    test.skip(info.project.name !== 'desktop', 'API only');
    const res = await request.post('/api/webhooks/graph?validationToken=Validation%3A%20abc');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/plain');
    expect(await res.text()).toBe('Validation: abc');
  });

  test('queues one sync for a burst of notifications, and refuses a wrong client state', async ({
    request,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'API only');
    const c = await company();
    const notification = (clientState: string) => ({
      value: [
        {
          subscriptionId: c.subscriptionId,
          clientState,
          changeType: 'created',
          resource: `Users/x/Messages/${newTraceId()}`,
        },
      ],
    });
    const good = graphClientState(E2E_AUTH_SECRET, c.mailboxId);
    for (let i = 0; i < 3; i++) {
      const res = await request.post('/api/webhooks/graph', { data: notification(good) });
      expect(res.status()).toBe(202);
    }
    // Three deliveries, one queued sync (a 10-second singleton window); mail.sync stores each message once.
    await expect.poll(() => syncJobs(c.mailboxId)).toBe(1);

    const forged = await request.post('/api/webhooks/graph', { data: notification('forged-state') });
    expect(forged.status()).toBe(202);
    const failures = await withDb((db) =>
      rawDb(db)
        .select()
        .from(schema.errorEvents)
        .where(
          and(eq(schema.errorEvents.tenantId, c.tenantId), eq(schema.errorEvents.kind, 'webhook.signature')),
        ),
    );
    expect(failures).toHaveLength(1);
    expect(await syncJobs(c.mailboxId)).toBe(1);

    const bad = await request.post('/api/webhooks/graph', { data: { nope: true } });
    expect(bad.status()).toBe(400);
  });
});

test.describe('Settings › Connections (M5)', () => {
  test('the demo tenant shows its connections and demo mailboxes as designed', async ({ page }) => {
    await signedIn(page, DEMO.khalid, '/app/settings/connections');
    const m = main(page);
    const cards = m.getByRole('region', { name: 'What is connected' });
    await expect(cards).toContainText('Microsoft 365');
    await expect(cards).toContainText('quotes@, accounts@ and ops@ mailboxes');
    await expect(cards).toContainText('+971 4 ··· 2210');
    await expect(cards).toContainText('WhatsApp Business');
    await expect(cards).toContainText('Zoho Books');
    await expect(cards).toContainText('needs the eAdaptor module');
    const boxes = m.getByRole('region', { name: 'Mailboxes' });
    await expect(boxes).toContainText('quotes@kanzaracargo.ae');
    await expect(boxes).toContainText('Demo mailboxes');
    // Demo mailboxes are never reconnected or paused.
    await expect(boxes.getByRole('button', { name: /Connect Microsoft 365|Pause/ })).toHaveCount(0);
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });

  test('an owner adds a mailbox and pauses it; connecting needs the server set up', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    await signedIn(page, c.owner.email, '/app/settings/connections', c.password);
    const boxes = main(page).getByRole('region', { name: 'Mailboxes' });
    await expect(boxes.getByRole('button', { name: 'Reconnect Microsoft 365' })).toBeDisabled();
    const address = `accounts-${newTraceId().slice(-6).toLowerCase()}@company.test`;
    await boxes.getByLabel('Mailbox address').fill(address);
    await boxes.getByLabel('What it is for').selectOption('accounts');
    await boxes.getByRole('button', { name: 'Add mailbox' }).click();
    await expect(boxes.getByRole('table')).toContainText(address);
    await boxes.getByRole('button', { name: `Pause ${address}` }).click();
    await confirmDialog(page, 'Pause');
    await expect(boxes.getByRole('row').filter({ hasText: address })).toContainText('Paused');
    await boxes.getByLabel('Mailbox address').fill(address);
    await boxes.getByRole('button', { name: 'Add mailbox' }).click();
    await expect(page.getByText('This mailbox is already connected.')).toBeVisible();
    await boxes.getByLabel('Mailbox address').fill('ceo@competitor.test');
    await boxes.getByRole('button', { name: 'Add mailbox' }).click();
    await expect(page.getByText('This address is not on one of your Microsoft 365 domains.')).toBeVisible();
  });

  test('a consent callback without the matching state is refused', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await company();
    await signedIn(page, c.owner.email, '/app/settings/connections', c.password);
    await page.goto(
      '/api/connect/microsoft/callback?tenant=7f0c6c7e-0000-4000-8000-000000000002&admin_consent=True&state=forged',
    );
    await expect(page).toHaveURL(/\/app\/settings\/connections\?error=state/);
    // A refused connection is an alert (crit notice), not a quiet status.
    await expect(main(page).getByRole('alert')).toContainText('expired or was opened in another browser');
    const conns = await withDb((db) =>
      rawDb(db).select().from(schema.connections).where(eq(schema.connections.tenantId, c.tenantId)),
    );
    expect(conns.map((x) => (x.config as { directoryId?: string }).directoryId)).toHaveLength(1);
    expect(conns[0]!.status).toBe('connected');
  });
});

/** A company with an organization, two open shipments and emails the crew could not place. */
async function sortingCompany() {
  return withDb(async (db) => {
    const t = await createTestTenant(db);
    const password = 'sorting-password-123';
    const owner = await createTestUser(db, t.id, { role: 'owner', email: uniqueEmail('owner'), password });
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Microsoft 365' })
      .returning({ id: schema.connections.id });
    const [org] = await rawDb(db)
      .insert(schema.organizations)
      .values({
        tenantId: t.id,
        name: 'Bluewave Textiles',
        nameNormalized: 'bluewave textiles',
        kind: 'customer',
      })
      .returning({ id: schema.organizations.id });
    const suffix = newTraceId().slice(-4);
    const refs = [`SRT-1${suffix}1`, `SRT-1${suffix}2`];
    for (const ref of refs) {
      await rawDb(db).insert(schema.shipments).values({
        tenantId: t.id,
        ref,
        mode: 'sea_fcl',
        direction: 'import',
        stage: 'in_transit',
        customerId: org!.id,
      });
    }
    // Its own connection: the setup's pool is closed by the time a test calls it.
    const message = (subject: string) =>
      withDb(async (db2) => {
        const [m] = await rawDb(db2)
          .insert(schema.messages)
          .values({
            tenantId: t.id,
            connectionId: conn!.id,
            channel: 'email',
            direction: 'inbound',
            externalId: newTraceId(),
            fromAddress: 'sana@bluewave.in',
            fromName: 'Sana Iyer',
            to: ['ops@company.test'],
            subject,
            bodyText: 'Any update on our boxes from Mumbai?',
            bodyHtmlSanitized: '<p>Any update on our boxes from <b>Mumbai</b>?</p>',
            summary: 'Customer asks for an update on the Mumbai containers.',
            classification: 'customer_query',
            status: 'needs_review',
            organizationId: org!.id,
            receivedAt: new Date(),
          })
          .returning({ id: schema.messages.id });
        return m!.id;
      });
    return { tenantId: t.id, owner, password, refs, message };
  });
}

test.describe('Emails to sort (M5)', () => {
  test('the list and the email page work at both widths, and a link teaches the crew', async ({ page }) => {
    const c = await sortingCompany();
    const subject = `Status of our boxes ${newTraceId().slice(-5)}`;
    const id = await c.message(subject);
    await signedIn(page, c.owner.email, '/app/inbox?view=review', c.password);
    const list = main(page).getByRole('region', { name: 'Messages' });
    await expect(list).toContainText(subject);
    await expect(list).toContainText('Which shipment?');
    await list.getByText(subject).click();
    await expect(page).toHaveURL(new RegExp(`/app/inbox/${id}\\?view=review`));
    const m = main(page);
    await expect(m.getByRole('region', { name: 'Email' })).toContainText(
      'Any update on our boxes from Mumbai?',
    );
    await expect(m).toContainText('Needs a person');
    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
    await m.getByLabel(c.refs[1]!).check();
    await m.getByRole('button', { name: 'Link to shipment' }).click();
    await expect(page).toHaveURL(/linked=1/);
    await expect(main(page).getByRole('status')).toContainText('The crew will remember this');
    await expect(main(page).getByRole('complementary', { name: 'About this message' })).toContainText(
      `A person linked it to ${c.refs[1]}`,
    );
    // Linked, it leaves Needs a person and shows under Linked.
    await page.goto('/app/inbox?view=linked');
    await expect(main(page).getByRole('region', { name: 'Messages' })).toContainText(subject);
    await page.goto('/app/inbox?view=review');
    await expect(main(page).getByRole('region', { name: 'Messages' })).not.toContainText(subject);
    const memory = await withDb((db) =>
      rawDb(db)
        .select()
        .from(schema.memoryItems)
        .where(
          and(
            eq(schema.memoryItems.tenantId, c.tenantId),
            eq(schema.memoryItems.promptKey, 'message.link_shipment'),
          ),
        ),
    );
    expect(memory).toHaveLength(1);
  });

  test('an unknown reference is refused; "not about a shipment" clears it from the list', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one run is enough');
    const c = await sortingCompany();
    const subject = `Lunch on Thursday ${newTraceId().slice(-5)}`;
    const id = await c.message(subject);
    await signedIn(page, c.owner.email, '/app', c.password);
    await expect(main(page).getByText('Operations Coordinator is unsure about 1 email')).toBeVisible();
    await expect(main(page).getByRole('link', { name: 'Sort them in Inbox' })).toHaveAttribute(
      'href',
      '/app/inbox?view=review',
    );
    await page.goto(`/app/inbox/${id}`);
    await main(page).getByLabel('Or type the shipment reference').fill('SRT-00000');
    await main(page).getByRole('button', { name: 'Link to shipment' }).click();
    await expect(page.getByText('No shipment SRT-00000.')).toBeVisible();
    await main(page).getByRole('button', { name: 'Not about a shipment' }).click();
    await confirmDialog(page, 'Yes, not about a shipment');
    await expect(page).toHaveURL(/\/app\/inbox\?view=review$/);
    await expect(main(page)).not.toContainText(subject);
    await expect(main(page)).toContainText('Nothing to sort');
    // Set aside, it is listed under All as ignored, never as unlinked.
    await page.goto(`/app/inbox/${id}`);
    await expect(main(page)).toContainText('A person marked it as not about a shipment');
    await page.goto('/app/inbox?view=unlinked');
    await expect(main(page).getByRole('region', { name: 'Messages' })).not.toContainText(subject);
  });
});
