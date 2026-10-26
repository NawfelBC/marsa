import { randomUUID } from 'node:crypto';
import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// "Re-price with today's rates" (02 §2.5.3): a quote whose approval expired before anyone sent it is
// priced again from its request. Both widths.

const password = 'quote-reprice-password-1';
const main = (page: Page) => page.locator('main:visible');

test('an expired, unsent quote is priced again from its request', async ({ page }) => {
  const db = testDb();
  let quoteId: string;
  let email: string;
  try {
    const t = await createTestTenant(db, { name: 'Reprice Freight', package: 'growth' });
    email = uniqueEmail('owner');
    await createTestUser(db, t.id, { role: 'owner', email, password, name: 'Khalid Test' });
    const [conn] = await rawDb(db)
      .insert(schema.connections)
      .values({ tenantId: t.id, kind: 'demo_email', status: 'connected', displayName: 'Mail' })
      .returning({ id: schema.connections.id });
    const [message] = await rawDb(db)
      .insert(schema.messages)
      .values({
        tenantId: t.id,
        connectionId: conn!.id,
        channel: 'email',
        direction: 'inbound',
        externalId: randomUUID(),
        fromAddress: 'hassan@almajidtrading.ae',
        subject: 'Air freight DXB to Frankfurt',
        bodyText: 'Hi, pls quote air freight DXB to Frankfurt, 3 pallets 120x80x100 cm, total 420 kg.',
        receivedAt: new Date(),
      })
      .returning({ id: schema.messages.id });
    const [quote] = await rawDb(db)
      .insert(schema.quotes)
      .values({
        tenantId: t.id,
        number: 'Q-2001',
        requestMessageId: message!.id,
        mode: 'air',
        originCode: 'AEDXB',
        destinationCode: 'DEFRA',
        status: 'expired',
        sourceChannel: 'email',
      })
      .returning({ id: schema.quotes.id });
    quoteId = quote!.id;
  } finally {
    await db.close();
  }

  await signedIn(page, email, `/app/quotes/${quoteId}`, password);
  const card = main(page).getByRole('region', { name: 'Expired before it was sent' });
  await card.getByRole('button', { name: 'Re-price with today’s rates' }).click();
  // The quote is back with the Pricing Officer: the card is gone and History says who asked.
  await expect(card).toHaveCount(0);
  await expect(main(page).getByRole('list', { name: 'History' })).toContainText(
    'Khalid Test asked the Pricing Officer to price Q-2001 again',
  );

  const check = testDb();
  try {
    const [row] = await rawDb(check)
      .select({ status: schema.quotes.status })
      .from(schema.quotes)
      .where(eq(schema.quotes.id, quoteId));
    expect(row!.status).not.toBe('expired');
  } finally {
    await check.close();
  }
});
