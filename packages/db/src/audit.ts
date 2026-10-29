import type { AuditActorType } from '@marsa/core/enums';
import type { CounterKey } from '@marsa/core/live';
import { TASK_ACTIONS, type TaskAction } from '@marsa/core/rules';
import { inTransaction, unwrap, type SystemDb, type TenantDb } from './scope';
import { auditLog, crewEvents } from './schema';

/**
 * The live counters a crew task row ticks (FEATURES-WOW §1 header): the same definitions as the metrics,
 * tasks = crew task audit rows, emails = messages processed, documents = documents read + invoices checked.
 */
const COUNTERS: Partial<Record<TaskAction, Partial<Record<CounterKey, number>>>> = {
  'message.processed': { emails: 1 },
  'document.extracted': { documents: 1 },
  'invoice.checked': { documents: 1 },
};

// The audit log is the product's "every action is logged" (07 §3.1): plain-English summaries, shown in
// crew activity, timelines and the audit explorer. Rows are append-only (database trigger).

export interface AuditEntry {
  action: string;
  summary: string;
  subjectType?: string | null;
  subjectId?: string | null;
  details?: Record<string, unknown>;
  aiCallId?: string | null;
  /** Also shown in "Live crew activity" (B32). */
  feed?: boolean;
  /** A decision no person or crew member made (a policy approval, 02 §2.5.3): recorded as the system. */
  asSystem?: boolean;
}

/** Writes one audit row as the scope's actor. Operators acting as a client user are recorded as operators. */
export async function writeAudit(scope: TenantDb, entry: AuditEntry): Promise<string> {
  const { actor } = scope.ctx;
  const impersonating = Boolean(actor.operatorId);
  const actorType: AuditActorType = impersonating ? 'operator' : entry.asSystem ? 'system' : actor.type;
  const details = impersonating
    ? { ...entry.details, impersonatedUserId: actor.userId }
    : (entry.details ?? {});
  const [row] = await unwrap(scope)
    .insert(auditLog)
    .values({
      tenantId: scope.tenantId,
      actorType,
      actorUserId: impersonating ? (actor.operatorId ?? null) : actor.userId,
      actorRoleKey: actor.crewRoleKey ?? null,
      action: entry.action,
      subjectType: entry.subjectType ?? null,
      subjectId: entry.subjectId ?? null,
      summary: entry.summary,
      details,
      feed: entry.feed ?? false,
      aiCallId: entry.aiCallId ?? null,
      traceId: scope.ctx.traceId,
      ip: scope.ctx.ip ?? null,
    })
    .returning({ id: auditLog.id });
  if (actorType === 'crew' && (TASK_ACTIONS as readonly string[]).includes(entry.action)) {
    await unwrap(scope)
      .insert(crewEvents)
      .values({
        tenantId: scope.tenantId,
        type: 'counter',
        roleKey: actor.crewRoleKey ?? null,
        payload: { deltas: { tasks: 1, ...COUNTERS[entry.action as TaskAction] } },
      });
  }
  return row!.id;
}

/**
 * Runs `fn` and writes its audit row in the same transaction, so a change and its history are never
 * separated. `entry` may depend on the result (e.g. the created row's id).
 */
export async function withAudit<T>(
  scope: TenantDb,
  entry: AuditEntry | ((result: T) => AuditEntry),
  fn: (tx: TenantDb) => Promise<T>,
): Promise<T> {
  return inTransaction(scope, async (tx) => {
    const result = await fn(tx);
    await writeAudit(tx, typeof entry === 'function' ? entry(result) : entry);
    return result;
  });
}

/** Audit rows for events outside a tenant scope (failed sign-in with an unknown email, operator actions). */
export async function writeSystemAudit(
  system: SystemDb,
  entry: AuditEntry & {
    tenantId: string | null;
    actorType: AuditActorType;
    actorUserId: string | null;
    ip?: string | null;
  },
): Promise<string> {
  // cross-tenant: system events (sign-in, operator actions) are recorded before or outside a tenant scope.
  const [row] = await unwrap(system)
    .insert(auditLog)
    .values({
      tenantId: entry.tenantId,
      actorType: entry.actorType,
      actorUserId: entry.actorUserId,
      action: entry.action,
      subjectType: entry.subjectType ?? null,
      subjectId: entry.subjectId ?? null,
      summary: entry.summary,
      details: entry.details ?? {},
      traceId: system.traceId,
      ip: entry.ip ?? null,
    })
    .returning({ id: auditLog.id });
  return row!.id;
}
