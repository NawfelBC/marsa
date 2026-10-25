import type { Logger } from '@marsa/observability';

/**
 * Runs a scheduled job's work tenant by tenant: one tenant's failure is logged and never holds up the
 * others (their next scheduled run picks it up). The job itself fails, and is retried, only when it was
 * for one tenant or every tenant failed.
 */
export async function eachTenant<T extends { tenantId: string }>(
  targets: T[],
  log: Logger,
  job: string,
  fn: (target: T) => Promise<void>,
): Promise<void> {
  const failures: unknown[] = [];
  for (const target of targets) {
    try {
      await fn(target);
    } catch (error) {
      failures.push(error);
      log.error({ event: `${job}.tenant_failed`, tenantId: target.tenantId, err: error });
    }
  }
  if (failures.length > 0 && (targets.length === 1 || failures.length === targets.length)) throw failures[0];
}
