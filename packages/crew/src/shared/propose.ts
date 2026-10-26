import { approvalRecipients } from '@marsa/core/approvals';
import type { Rules } from '@marsa/core/rules';
import { approvalsRepo, usersRepo, type approvalsRepo as ApprovalsRepo, type TenantDb } from '@marsa/db';
import type { Notifier } from '@marsa/integrations';
import type { Logger } from '@marsa/observability';

// How every crew member hands a draft to people (02 §2.5): one approval per natural key, and an in-app
// notification to the people of its department who may decide it. Nothing is sent from here; the
// approval executor sends once a person approves, or once a policy the operator unlocked approves a
// routine draft (02 §2.5.3).

export interface ProposeDeps {
  scope: TenantDb;
  notifier: Notifier;
  rules: Rules;
  now: Date;
  log?: Logger;
  /**
   * Queues the executor for a draft a policy approved. Without it the recovery job picks the approval up
   * within about 20 minutes (it re-queues approved approvals left without a job).
   */
  execute?: (approvalId: string) => Promise<void>;
}

export async function proposeApproval(
  deps: ProposeDeps,
  input: ApprovalsRepo.CreateApprovalInput,
): Promise<{ id: string; created: boolean; notified: string[]; byPolicy?: string | null }> {
  const result = await approvalsRepo.createApproval(deps.scope, input, { rules: deps.rules, now: deps.now });
  if (!result.created) return { ...result, notified: [] };
  if (result.byPolicy) {
    await deps.execute?.(result.id);
    return { ...result, notified: [] };
  }
  const approval = await approvalsRepo.getApproval(deps.scope, result.id);
  const team = await usersRepo.listUsers(deps.scope);
  const recipients = approvalRecipients(
    team.filter((u) => u.role !== 'operator').map((u) => ({ ...u, role: u.role })),
    {
      kind: input.kind,
      amountMinor: input.amountMinor ?? null,
      belowMarginFloor: approval?.payload.belowMarginFloor === true,
      department: approval?.assignedDepartment ?? null,
    },
    deps.rules,
  );
  if (recipients.length === 0) return { ...result, notified: [] };
  try {
    await deps.notifier.notify({
      tenantId: deps.scope.tenantId,
      recipients: recipients.map((userId) => ({ userId })),
      channels: ['in_app'],
      kind: 'approval_assigned',
      title: input.title,
      body: input.summary ?? null,
      link: `/app/approvals/${result.id}`,
      traceId: deps.scope.ctx.traceId,
    });
  } catch (error) {
    // The approval exists and shows in the queue; a failed notification must not undo the draft.
    deps.log?.warn({ event: 'approval.notify_failed', approvalId: result.id, err: error });
    return { ...result, notified: [] };
  }
  return { ...result, notified: recipients };
}
