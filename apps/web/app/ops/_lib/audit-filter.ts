import { CREW, type CrewRoleKey } from '@marsa/core/crew';
import { AUDIT_ACTOR_TYPES, type AuditActorType } from '@marsa/core/enums';
import type { opsConsoleRepo } from '@marsa/db';
import { dateParam, param } from './query';

// The audit explorer's filter from the query string, shared by the page and the CSV export.
export function auditFilter(
  sp: Record<string, string | string[] | undefined>,
  tenantId: string | null,
): opsConsoleRepo.AuditFilter {
  const actor = param(sp, 'actor');
  const role = param(sp, 'role');
  const to = dateParam(sp, 'to');
  return {
    tenantId,
    actorType:
      actor && (AUDIT_ACTOR_TYPES as readonly string[]).includes(actor) ? (actor as AuditActorType) : null,
    crewRoleKey: role && Object.hasOwn(CREW, role) ? (role as CrewRoleKey) : null,
    action: param(sp, 'action') ?? null,
    subjectType: param(sp, 'subjectType') ?? null,
    subjectId: param(sp, 'subjectId') ?? null,
    from: dateParam(sp, 'from'),
    to: to ? new Date(to.getTime() + 86_400_000) : null,
    text: param(sp, 'q') ?? null,
  };
}

/** Operator-only actions are highlighted (07 §4.7). */
export function isOperatorAction(row: { actorType: string; action: string }): boolean {
  return row.actorType === 'operator' || row.action.startsWith('operator.') || row.action.startsWith('demo.');
}

/** One CSV cell: quoted, with formula-looking values neutralised for spreadsheets. */
export function csvCell(value: unknown): string {
  let text =
    value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
