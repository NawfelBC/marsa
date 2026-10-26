import type { TenantDb } from '@marsa/db';
import type { JobName } from '@marsa/jobs';

export type SendJob = (
  job: JobName,
  payload: Record<string, unknown>,
  options: { startAfterSeconds?: number },
) => Promise<unknown>;

/**
 * The executor for a draft a policy approved (02 §2.5.3), queued as a person's approval is. Without a
 * queue (some tests) the recovery job picks the approval up instead.
 */
export function policyExecute(send: SendJob | undefined, scope: TenantDb) {
  return send
    ? {
        execute: async (approvalId: string) => {
          await send(
            'approval.execute',
            { approvalId, tenantId: scope.tenantId, traceId: scope.ctx.traceId },
            {},
          );
        },
      }
    : {};
}
