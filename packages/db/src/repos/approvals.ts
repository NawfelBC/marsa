import { canDecide, type Decider } from '@marsa/core/approvals';
import { APPROVAL_PRIORITIES } from '@marsa/core/enums';
import type { Rules } from '@marsa/core/rules';
import { eq } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { approvals } from '../schema';

// Reading the approval queue. Creating and deciding approvals arrive with the approvals engine (M4).

async function pending(scope: TenantDb) {
  return unwrap(scope)
    .select({
      id: approvals.id,
      crewRoleKey: approvals.crewRoleKey,
      kind: approvals.kind,
      title: approvals.title,
      summary: approvals.summary,
      priority: approvals.priority,
      amountMinor: approvals.amountMinor,
      currency: approvals.currency,
      assignedDepartment: approvals.assignedDepartment,
      shipmentId: approvals.shipmentId,
      subjectType: approvals.subjectType,
      subjectId: approvals.subjectId,
      payload: approvals.payload,
      createdAt: approvals.createdAt,
    })
    .from(approvals)
    .where(tenantWhere(scope, approvals.tenantId, eq(approvals.status, 'pending')));
}

export type PendingApproval = Awaited<ReturnType<typeof pending>>[number];

/**
 * Pending approvals the user can decide (role, amount limits, margin floor), ordered by priority, then
 * newest first (B34: the mockup order; 02 §2.4 said oldest first). The nav badge counts these with the
 * department filter on "All".
 */
export async function pendingForUser(
  scope: TenantDb,
  user: Decider,
  rules: Rules,
): Promise<PendingApproval[]> {
  const rows = await pending(scope);
  return rows
    .filter(
      (a) =>
        canDecide(
          user,
          { kind: a.kind, amountMinor: a.amountMinor, belowMarginFloor: a.payload.belowMarginFloor === true },
          rules,
        ).allowed,
    )
    .sort(
      (a, b) =>
        APPROVAL_PRIORITIES.indexOf(a.priority) - APPROVAL_PRIORITIES.indexOf(b.priority) ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
}
