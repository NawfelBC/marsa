import { expect, test } from '@playwright/test';

test('liveness endpoint reports ok and every response carries a trace id', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({ status: 'ok', service: 'web' });
  expect(response.headers()['x-trace-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('a valid incoming trace id is kept, an invalid one replaced', async ({ request }) => {
  const kept = await request.get('/api/health', { headers: { 'x-trace-id': '01JBCDEFGHJKMNPQRS7K2Q9XH4' } });
  expect(kept.headers()['x-trace-id']).toBe('01JBCDEFGHJKMNPQRS7K2Q9XH4');
  const replaced = await request.get('/api/health', { headers: { 'x-trace-id': '<script>' } });
  expect(replaced.headers()['x-trace-id']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('unknown routes show the kit-styled not-found page', async ({ page }) => {
  const response = await page.goto('/does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: "This page doesn't exist" })).toBeVisible();
});

test('a server error shows the MR- reference of the failed request', async ({ page }) => {
  const response = await page.goto('/dev/boom');
  const traceId = response?.headers()['x-trace-id'] ?? '';
  expect(traceId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  const expected = `MR-${traceId.slice(-8, -4)}-${traceId.slice(-4)}`;
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toBeVisible();
  await expect(page.getByText(`Reference: ${expected}`)).toBeVisible();
});
