import type { ClientRole, Department, Role } from './enums';

// Who may do what (04-architecture §7). Enforced server-side in every action; the UI only mirrors it.

const RANK: Record<ClientRole, number> = { staff: 0, manager: 1, owner: 2 };

export function isClientRole(role: Role): role is ClientRole {
  return role !== 'operator';
}

/** True when `role` is at least `minimum` (staff < manager < owner). Operators are not client roles. */
export function hasAtLeast(role: Role, minimum: ClientRole): boolean {
  return isClientRole(role) && RANK[role] >= RANK[minimum];
}

export interface Actor {
  role: Role;
  department: Department | null;
}

/** Settings › Team and access: owners only (and an operator acting through impersonation). */
export function canManageTeam(actor: Actor): boolean {
  return actor.role === 'owner';
}

/** Rules and settings: owners everywhere, managers for their department's sections. */
export function canEditSettings(actor: Actor, sectionDepartment: Department | 'all'): boolean {
  if (actor.role === 'owner') return true;
  if (actor.role !== 'manager') return false;
  return sectionDepartment !== 'all' && actor.department === sectionDepartment;
}

/** Mark a quote won or lost (02 §2.9): the owner, management and the sales team. */
export function canRecordQuoteOutcome(actor: Actor): boolean {
  if (!isClientRole(actor.role)) return false;
  return actor.role === 'owner' || actor.department === 'sales' || actor.department === 'management';
}

/**
 * Money on a page (balances, margins, invoice amounts): hidden from operations staff when the company turned
 * `showFinancialsToOperations` off (Settings › Display). Managers and everyone else always see it.
 */
export function seesFinancials(actor: Actor, showFinancialsToOperations: boolean): boolean {
  return showFinancialsToOperations || !(actor.role === 'staff' && actor.department === 'operations');
}

/** Work a tender (02 §3.12): upload, confirm the mapping, edit prices, send gaps, prepare the submission. */
export function canWorkTenders(actor: Actor): boolean {
  if (!isClientRole(actor.role)) return false;
  return (
    actor.role === 'owner' ||
    actor.role === 'manager' ||
    actor.department === 'sales' ||
    actor.department === 'management'
  );
}

/** The operator console (/ops) exists only for operators; everyone else gets a 404. */
export function canUseOperatorConsole(role: Role): boolean {
  return role === 'operator';
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  operator: 'Marsa operator',
};
