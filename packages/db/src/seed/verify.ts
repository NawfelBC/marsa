import { anchorNow, type Anchor } from '@marsa/core/anchor';
import { calendarWeek, deltaPercent, localDay, previousPeriod, workdaySoFar } from '@marsa/core/metrics';
import { DEMO_CANONICAL, DEMO_TENANT } from '@marsa/fixtures';
import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../client';
import * as metrics from '../metrics';
import { approvalsRepo, shipmentViewsRepo, tenantsRepo } from '../repos';
import { fromHandle, forTenant, systemContext } from '../scope';
import * as s from '../schema';
import { newTraceId } from '@marsa/core/trace';
import type { DbHandle } from '../client';

// seed:verify (09 §1.6): recomputes every canonical value the screens show from the database, through
// the same query functions the UI uses, and reports each difference.

export interface VerifyDifference {
  item: string;
  expected: unknown;
  actual: unknown;
}

/** The anchor the demo tenant was last seeded with (from its `demo.seeded` audit row). */
export async function seededAnchor(db: Database, tenantId: string): Promise<Anchor | null> {
  const [row] = await db
    .select({ details: s.auditLog.details })
    .from(s.auditLog)
    .where(and(eq(s.auditLog.tenantId, tenantId), eq(s.auditLog.action, 'demo.seeded')))
    .orderBy(desc(s.auditLog.createdAt))
    .limit(1);
  return (row?.details.anchor as Anchor | undefined) ?? null;
}

export async function verifyDemoSeed(
  handle: DbHandle,
): Promise<{ anchor: Anchor; differences: VerifyDifference[] }> {
  const database = handle.db;
  const [tenant] = await database.select().from(s.tenants).where(eq(s.tenants.slug, DEMO_TENANT.slug));
  if (!tenant) throw new Error('The demo tenant is not seeded (run pnpm db:seed)');
  const anchor = await seededAnchor(database, tenant.id);
  if (!anchor) throw new Error('No demo.seeded audit row: re-run pnpm db:seed');
  const now = anchorNow(anchor);
  const tz = tenant.timezone;
  const scope = forTenant(fromHandle(handle), systemContext(tenant.id, newTraceId()));
  const differences: VerifyDifference[] = [];
  const check = (item: string, expected: unknown, actual: unknown) => {
    if (JSON.stringify(expected) !== JSON.stringify(actual)) differences.push({ item, expected, actual });
  };
  const c = DEMO_CANONICAL;
  const rules = await tenantsRepo.getRules(scope);

  // Mission Control.
  const today = workdaySoFar(now, tz, rules.general.workdayStart);
  const tasks = await metrics.tasksHandled(scope, today);
  const lastWeek = await metrics.tasksHandled(scope, previousPeriod('today', today, tz));
  check('tasks since workday start', c.missionControl.tasksSinceWorkdayStart, tasks);
  check('tasks same window last week', c.missionControl.tasksSameWindowLastWeek, lastWeek);
  check('tasks delta %', c.missionControl.tasksDeltaPercent, deltaPercent(tasks, lastWeek));
  const crew = await metrics.crewWorking(scope, now);
  check(
    'crew hired / working',
    [c.missionControl.crewHired, c.missionControl.crewWorking],
    [crew.hired, crew.working],
  );
  check(
    '"All 8 crew members working" (continuous crew all working)',
    [8, 8],
    [crew.continuous, crew.continuousWorking],
  );
  const day = localDay(now, tz);
  check(
    'approved without edits %',
    c.missionControl.approvedWithoutEditsPercent,
    (await metrics.approvedWithoutEdits(scope, day)).percent,
  );
  const quotes = await metrics.quoteRequestStats(scope, day);
  check('quote requests', c.missionControl.quoteRequests, quotes.requests);
  check('median first reply (s)', c.missionControl.medianFirstReplySeconds, quotes.medianFirstReplySeconds);
  check('answered within 30 min', c.missionControl.answeredWithin30, quotes.answeredWithin30);
  const checked = await metrics.checkedStats(scope, day);
  check('documents checked today', c.missionControl.checkedDocuments, checked.documents);
  check('invoices checked today', c.missionControl.checkedInvoices, checked.invoices);
  check('mismatches today', c.missionControl.mismatches, checked.mismatches);
  check('money flagged (minor)', c.missionControl.moneyFlaggedMinor, checked.moneyFlaggedMinor);
  check('money flagged invoices', c.missionControl.moneyFlaggedInvoices, checked.moneyFlaggedInvoices);
  check('VAT at risk today (minor)', 23_000, checked.vatAtRiskMinor);
  const [faisal] = await database
    .select({ role: s.users.role, approvalLimitMinor: s.users.approvalLimitMinor })
    .from(s.users)
    .where(and(eq(s.users.tenantId, tenant.id), eq(s.users.email, 'faisal@khaleejcargo.ae')));
  const pending = await approvalsRepo.pendingForUser(scope, faisal!, rules);
  check('approvals Faisal can decide', c.missionControl.pendingForFaisal, pending.length);
  check(
    'waiting for your decision (top 5)',
    c.missionControl.waitingForDecision,
    pending.slice(0, 5).map((a) => a.title),
  );
  const activity = await metrics.latestCrewActivity(scope, 6, now);
  check(
    'live crew activity',
    c.missionControl.activity,
    activity.map((a) => a.summary),
  );
  const attention = await shipmentViewsRepo.needingAttention(scope, { now, timeZone: tz });
  check(
    'shipments needing attention',
    c.missionControl.needingAttention,
    attention.map((r) => r.ref),
  );

  // Shipments.
  const k = await shipmentViewsRepo.kpis(scope, { now, timeZone: tz });
  check('active shipments', c.shipments.active, k.active);
  check('arriving this week', c.shipments.arriving, k.arriving);
  check('departing this week', c.shipments.departing, k.departing);
  check('documents complete %', c.shipments.documentsCompletePercent, k.documentsCompletePercent);
  check('need attention', c.shipments.needAttention, k.needAttention);
  const page = await shipmentViewsRepo.listRows(scope, { now, timeZone: tz });
  check(
    'first page',
    c.shipments.firstPage,
    page.rows.map((r) => r.ref),
  );
  check(
    'first page status chips',
    [
      'Invoice missing',
      'Mismatch',
      'Quote awaiting approval',
      'Customs papers',
      'On track',
      'On track',
      'Booking confirmed',
      'On track',
      'Waiting for shipper',
      'Delivered today',
    ],
    page.rows.map((r) => r.state.label),
  );
  check(
    'first page documents',
    ['5/7', '6/6', '1/4', '4/5', '7/7', '4/4', '5/6', '3/3', '2/6', '5/5'],
    page.rows.map((r) => `${r.documents.received}/${r.documents.required}`),
  );
  const thisWeek = calendarWeek(now, tz);
  const week43 = await metrics.tasksHandled(scope, {
    start: new Date(thisWeek.start.getTime() - 7 * 86_400_000),
    end: thisWeek.start,
  });
  check('last full week (week 43) tasks', 3412, week43);
  check('list total', c.shipments.active, page.total);

  // Shipment detail.
  const detail = await shipmentViewsRepo.detail(scope, c.detail.ref, { now, timeZone: tz });
  check('KCS-10318 documents', c.detail.documents, detail?.row.documents);
  check('KCS-10318 emails', c.detail.emails, detail?.emails.count);
  check(
    'KCS-10318 money',
    [c.detail.billedMinor, c.detail.costMinor],
    [detail?.financials?.billedTotalMinor, detail?.financials?.costTotalMinor],
  );
  return { anchor, differences };
}
