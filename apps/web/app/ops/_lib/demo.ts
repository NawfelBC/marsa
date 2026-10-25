import { DEMO_TENANT } from '@marsa/fixtures';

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
