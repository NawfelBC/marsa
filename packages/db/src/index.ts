// Public API of @marsa/db for apps and crew code: tenant-scoped repositories behind opaque handles.
// Raw database access is in `@marsa/db/admin` (migrations, seed, tests) and is not importable by apps.
export { writeAudit, withAudit, type AuditEntry } from './audit';
export { connect, type ConnectOptions } from './client';
export { databaseReadiness, EXPECTED_MIGRATION, type ReadinessCheck } from './readiness';
export {
  recordErrorEvent,
  recordJobEvent,
  recordRequest,
  type ErrorEventInput,
  type JobEventInput,
  type RequestLogInput,
} from './observability';
export { heartbeatsTableExists, latestHeartbeat, pruneHeartbeats, recordHeartbeat } from './heartbeats';
export {
  hashPassword,
  passwordProblems,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
  newToken,
  hashToken,
} from './passwords';
export * from './repos';
export type { CrewHold } from './repos/crew-system';
export type { SupplierContactRow } from './repos/supplier-contacts';
export { embedFixtureKey } from './seed/knowledge';
export * as metrics from './metrics';
export {
  asOperator,
  asSystem,
  forTenant,
  inTransaction,
  readOnlyTransaction,
  systemContext,
  type Actor,
  type Db,
  type OperatorDb,
  type SystemDb,
  type TenantContext,
  type TenantDb,
} from './scope';
export { bumpSequenceTo, nextSequenceValue } from './sequences';
export { writeSystemAudit } from './audit';
