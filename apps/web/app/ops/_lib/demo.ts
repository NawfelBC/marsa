import { DEMO_TENANT, DEMO_USERS } from '@marsa/fixtures';

/**
 * The demo tenant an /ops/demo page works on: the one picked in the header, else the seeded demo
 * company, else any demo tenant.
 */
export function pickDemoTenant<T extends { id: string; slug: string; isDemo: boolean }>(
  tenants: T[],
  pickedId: string | null,
): T | null {
  const demos = tenants.filter((t) => t.isDemo);
  return (
    demos.find((t) => t.id === pickedId) ?? demos.find((t) => t.slug === DEMO_TENANT.slug) ?? demos[0] ?? null
  );
}

/** Who presents the demo (09 §1.2: Faisal), so "Impersonate" opens the app as the audience sees it. */
export function demoPresenter<T extends { email: string; isActive: boolean; role: string }>(
  users: T[],
): T | null {
  const email = DEMO_USERS[0]?.email;
  return users.find((u) => u.email === email && u.isActive && u.role !== 'operator') ?? null;
}
