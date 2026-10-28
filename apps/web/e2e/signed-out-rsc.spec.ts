import { expect, test } from '@playwright/test';

// After a server action's redirect, Next fetches the target itself with the action's `Accept:
// text/x-component`. For a visitor the proxy cannot see as signed in, that fetch must not be answered with a
// redirect to /login: Next would follow it and show the sign-in page under the target's URL (B96 and the
// tenant-creation report). Page loads still go to the sign-in page.
for (const path of ['/ops/tenants/00000000-0000-4000-8000-000000000000', '/app/shipments']) {
  test(`signed out: ${path} after an action is a plain 401, as a page it redirects to sign-in`, async ({
    request,
  }) => {
    const followUp = await request.get(path, { headers: { accept: 'text/x-component' }, maxRedirects: 0 });
    expect(followUp.status()).toBe(401);

    const page = await request.get(path, { headers: { accept: 'text/html' }, maxRedirects: 0 });
    expect(page.status()).toBe(307);
    expect(page.headers()['location']).toContain('/login?next=');
  });
}
