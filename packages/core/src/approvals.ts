import type { ApprovalKind, ClientRole, Department, Role } from './enums';
import { hasAtLeast } from './roles';
import type { Rules } from './rules';

// Approval limits (02 §2.2 `approvals.limits`, §2.5.3): which role an approval needs, and whether a given
// user may decide it. Amounts are minor units; a limit is inclusive (exactly the limit is allowed).

export interface LimitInput {
  kind: ApprovalKind;
  amountMinor: number | null;
  /** The quote is below the customer's margin floor (02 §2.5.2). */
  belowMarginFloor?: boolean;
}

const maxRole = (a: ClientRole, b: ClientRole): ClientRole => (hasAtLeast(a, b) ? a : b);

/** The minimum role required to decide an approval. */
export function requiredRoleFor(input: LimitInput, rules: Rules): ClientRole {
  const { limits } = rules.approvals;
  let required: ClientRole = 'staff';
  if (input.kind === 'submit_tender') required = limits.submit_tender.requiredRole;
  // B281: an imported sheet prices every later quote on its lanes, as Settings › Rate sheets does: a
  // manager or the owner decides it, never staff.
  if (input.kind === 'import_rate_sheet') required = 'manager';
  if (
    input.kind === 'send_quote' ||
    input.kind === 'post_supplier_invoice' ||
    input.kind === 'bill_unbilled_cost'
  ) {
    const limit = limits[input.kind];
    const amount = input.amountMinor;
    // An amount-based approval whose amount is unknown needs the highest level, never the lowest.
    required =
      amount === null
        ? 'owner'
        : amount <= limit.staffMaxMinor
          ? 'staff'
          : amount <= limit.managerMaxMinor
            ? 'manager'
            : 'owner';
  }
  if (input.kind === 'send_quote' && input.belowMarginFloor) {
    required = maxRole(required, rules.approvals.belowMinimumMarginRequires);
  }
  return required;
}

export interface Decider {
  role: Role;
  /** users.approval_limit_minor: overrides the role's amount limit for amount-based kinds. */
  approvalLimitMinor: number | null;
}

export type DecisionCheck =
  { allowed: true } | { allowed: false; reason: string; needs: ClientRole | 'operator_confirmation' };

const ROLE_NAME: Record<ClientRole, string> = {
  staff: 'a staff member',
  manager: 'a manager',
  owner: 'the owner',
};

/** Whether `decider` may approve. Operators never approve directly; they act through impersonation. */
export function canDecide(decider: Decider, input: LimitInput, rules: Rules): DecisionCheck {
  if (decider.role === 'operator') {
    return {
      allowed: false,
      reason: 'Operators approve only while acting on behalf of a client user.',
      needs: 'operator_confirmation',
    };
  }
  const required = requiredRoleFor(input, rules);
  const amountBased =
    input.kind === 'send_quote' ||
    input.kind === 'post_supplier_invoice' ||
    input.kind === 'bill_unbilled_cost';
  // A personal limit replaces the role's amount limit, but never the margin-floor or tender role rule.
  if (amountBased && decider.approvalLimitMinor !== null && decider.role !== 'owner') {
    const roleRule =
      input.kind === 'send_quote' && input.belowMarginFloor
        ? rules.approvals.belowMinimumMarginRequires
        : 'staff';
    if (!hasAtLeast(decider.role, roleRule)) {
      return {
        allowed: false,
        reason: `Needs ${ROLE_NAME[roleRule]}: this quote is below the minimum margin.`,
        needs: roleRule,
      };
    }
    if (input.amountMinor !== null && input.amountMinor <= decider.approvalLimitMinor)
      return { allowed: true };
    return {
      allowed: false,
      reason: `Above your approval limit. Needs ${ROLE_NAME[required]}.`,
      needs: required,
    };
  }
  if (hasAtLeast(decider.role, required)) return { allowed: true };
  return { allowed: false, reason: `Needs ${ROLE_NAME[required]}.`, needs: required };
}

export interface TeamMemberForRouting extends Decider {
  id: string;
  department: Department | null;
  isActive: boolean;
}

/**
 * Who is notified of a new approval (02 §2.5, M4 "assigned to a user's role/department"): the active
 * users of its department who may decide it; when nobody there can, the managers and owner who can.
 */
export function approvalRecipients(
  team: TeamMemberForRouting[],
  input: LimitInput & { department: Department | null },
  rules: Rules,
): string[] {
  const deciders = team.filter(
    (u) => u.isActive && u.role !== 'operator' && canDecide(u, input, rules).allowed,
  );
  const inDepartment = deciders.filter((u) => input.department !== null && u.department === input.department);
  if (inDepartment.length > 0) return inDepartment.map((u) => u.id);
  const senior = deciders.filter((u) => u.role === 'manager' || u.role === 'owner');
  return (senior.length > 0 ? senior : deciders).map((u) => u.id);
}
