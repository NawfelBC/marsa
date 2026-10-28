import { rawDb, schema } from '@marsa/db/admin';
import { createTestTenant, createTestUser, testDb } from '@marsa/db/testing';
import { eq } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { signedIn, uniqueEmail } from './helpers';

// One light/dark preference (design/IMPLEMENTATION.md §6, B169): rendered on the server from the cookie
// (no flash), defaults by route, switched in place, saved to the profile and brought back at sign-in.

async function withDb<T>(fn: (db: ReturnType<typeof testDb>) => Promise<T>): Promise<T> {
  const db = testDb();
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

/** The theme in the HTML the server sent, before any script ran. */
async function servedTheme(page: import('@playwright/test').Page, path: string) {
  const html = await (await page.request.get(path)).text();
  return /<html[^>]*data-theme="(light|dark)"/.exec(html)?.[1];
}

test('the server renders the route default, or the stored choice', async ({ page, context, baseURL }) => {
  expect(await servedTheme(page, '/')).toBe('light');
  expect(await servedTheme(page, '/login')).toBe('dark');
  await context.addCookies([{ name: 'marsa-theme', value: 'light', url: baseURL! }]);
  expect(await servedTheme(page, '/login')).toBe('light');
  await context.addCookies([{ name: 'marsa-theme', value: 'dark', url: baseURL! }]);
  expect(await servedTheme(page, '/')).toBe('dark');
  // A tampered value falls back to the default.
  await context.addCookies([{ name: 'marsa-theme', value: 'blue', url: baseURL! }]);
  expect(await servedTheme(page, '/login')).toBe('dark');
});

test('the switch changes the page in place, survives a reload and follows the person', async ({
  page,
  context,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the switch is in the desktop sidebar; More has the phone one');
  // Its own user: the saved choice must not change the demo users other tests sign in as.
  const user = await withDb(async (db) => {
    const tenant = await createTestTenant(db);
    return createTestUser(db, tenant.id, {
      role: 'owner',
      email: uniqueEmail('theme'),
      password: 'owner-password-123',
    });
  });
  await signedIn(page, user.email, '/app', 'owner-password-123');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const before = page.url();
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  expect(page.url()).toBe(before);
  await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible();
  expect((await context.cookies()).find((c) => c.name === 'marsa-theme')?.value).toBe('light');

  await page.reload();
  expect(await servedTheme(page, '/app')).toBe('light');
  await expect(html).toHaveAttribute('data-theme', 'light');

  // Saved to the profile, so a new browser gets it at sign-in.
  await expect
    .poll(() =>
      withDb(async (db) => {
        const [row] = await rawDb(db)
          .select({ theme: schema.users.theme })
          .from(schema.users)
          .where(eq(schema.users.id, user.id));
        return row?.theme;
      }),
    )
    .toBe('light');
  await context.clearCookies();
  await signedIn(page, user.email, '/app', 'owner-password-123');
  expect((await context.cookies()).find((c) => c.name === 'marsa-theme')?.value).toBe('light');
  await expect(html).toHaveAttribute('data-theme', 'light');
});
