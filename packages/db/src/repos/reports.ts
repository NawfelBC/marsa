import type { ReportPeriodKind } from '@marsa/core/enums';
import { and, desc, eq } from 'drizzle-orm';
import { tenantWhere, unwrap, type TenantDb } from '../scope';
import { metricSnapshots, reports } from '../schema';

// The Chief of Staff's results reports (02 §2.12, §3.5): one per week or month, its figures and the
// narrative in English and Arabic (D30). Composing again replaces it.

export type Report = typeof reports.$inferSelect;

export async function saveReport(
  scope: TenantDb,
  input: {
    periodKind: ReportPeriodKind;
    periodStart: string;
    periodEnd: string;
    metrics: Record<string, unknown>;
    narrative: Record<string, unknown> | null;
    aiCallId: string | null;
  },
): Promise<string> {
  const [row] = await unwrap(scope)
    .insert(reports)
    .values({ ...input, tenantId: scope.tenantId })
    .onConflictDoUpdate({
      target: [reports.tenantId, reports.periodKind, reports.periodStart],
      set: {
        periodEnd: input.periodEnd,
        metrics: input.metrics,
        narrative: input.narrative,
        aiCallId: input.aiCallId,
      },
    })
    .returning({ id: reports.id });
  return row!.id;
}

export async function getReport(
  scope: TenantDb,
  input: { periodKind: ReportPeriodKind; periodStart: string },
): Promise<Report | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(reports)
    .where(
      tenantWhere(
        scope,
        reports.tenantId,
        and(eq(reports.periodKind, input.periodKind), eq(reports.periodStart, input.periodStart)),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function latestReport(scope: TenantDb, periodKind: ReportPeriodKind): Promise<Report | null> {
  const [row] = await unwrap(scope)
    .select()
    .from(reports)
    .where(tenantWhere(scope, reports.tenantId, eq(reports.periodKind, periodKind)))
    .orderBy(desc(reports.periodStart))
    .limit(1);
  return row ?? null;
}

/** The report periods there are, newest first ("Earlier reports"). */
export async function listReports(scope: TenantDb, periodKind: ReportPeriodKind, limit = 26) {
  return unwrap(scope)
    .select({
      id: reports.id,
      periodKind: reports.periodKind,
      periodStart: reports.periodStart,
      periodEnd: reports.periodEnd,
      createdAt: reports.createdAt,
    })
    .from(reports)
    .where(tenantWhere(scope, reports.tenantId, eq(reports.periodKind, periodKind)))
    .orderBy(desc(reports.periodStart))
    .limit(limit);
}

/** The day's figures kept for history (metrics.rollup, nightly): written once, rewritten if run again. */
export async function saveSnapshot(
  scope: TenantDb,
  input: { date: string; metrics: Record<string, number> },
) {
  await unwrap(scope)
    .insert(metricSnapshots)
    .values({ tenantId: scope.tenantId, date: input.date, metrics: input.metrics })
    .onConflictDoUpdate({
      target: [metricSnapshots.tenantId, metricSnapshots.date],
      set: { metrics: input.metrics },
    });
}

export async function snapshotOn(scope: TenantDb, date: string) {
  const [row] = await unwrap(scope)
    .select()
    .from(metricSnapshots)
    .where(tenantWhere(scope, metricSnapshots.tenantId, eq(metricSnapshots.date, date)))
    .limit(1);
  return row ?? null;
}
