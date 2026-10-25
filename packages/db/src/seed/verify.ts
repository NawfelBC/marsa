import { anchorDate, anchorNow, type Anchor } from '@marsa/core/anchor';
import { buildOptions } from '@marsa/core/freight';
import { parsePayload } from '@marsa/core/approval-kinds';
import {
  calendarWeek,
  deltaPercent,
  localDay,
  periodSoFar,
  previousPeriod,
  workdaySoFar,
} from '@marsa/core/metrics';
import { DEMO_CANONICAL, DEMO_TENANT } from '@marsa/fixtures';
import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../client';
import * as metrics from '../metrics';
import {
  approvalsRepo,
  briefsRepo,
  messagesRepo,
  organizationsRepo,
  pricingRepo,
  quotesRepo,
  reportsRepo,
  shipmentViewsRepo,
  tenantsRepo,
  usersRepo,
} from '../repos';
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

  // Supplier invoices: October so far and September (09 §1.5).
  const month = periodSoFar('month', now, tz, rules.general.workdayStart);
  const invoices = await metrics.invoiceStats(scope, month);
  const m = c.invoices.month;
  check('invoices checked this month', m.checked, invoices.checked);
  check('suppliers this month', m.suppliers, invoices.suppliers);
  check('invoices posted this month', m.posted, invoices.posted);
  check('invoices flagged this month', m.flagged, invoices.flagged);
  check('flagged by category', m.flaggedByCategory, invoices.flaggedByCategory);
  check('money flagged this month (minor)', m.moneyFlaggedMinor, invoices.moneyFlaggedMinor);
  check('VAT at risk this month (minor)', m.vatAtRiskMinor, invoices.vatAtRiskMinor);
  const september = { start: previousPeriod('month', month, tz).start, end: month.start };
  check(
    'invoices checked last month (whole month)',
    c.invoices.previousMonthChecked,
    (await metrics.invoiceStats(scope, september)).checked,
  );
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

  // Approval #1, Q-1194 (09 §1.5): the breakdown, checks, customer context and a valid draft.
  const q1194 = pending.find((a) => a.kind === 'send_quote' && a.title === 'Quote ready: Air DXB → FRA');
  const payload = q1194 ? parsePayload('send_quote', q1194.payload) : null;
  check('Q-1194 approval payload is a valid send_quote draft', true, payload?.ok ?? false);
  if (payload?.ok) {
    const quote = await quotesRepo.getQuoteDetail(scope, payload.payload.quoteId);
    check('Q-1194 number', 'Q-1194', quote?.number);
    check(
      'Q-1194 option costs / totals / margins (minor)',
      [
        [587_000, 669_200, 82_200],
        [510_200, 581_600, 71_400],
      ],
      quote?.options.map((o) => [o.costMinor, o.totalMinor, o.marginMinor]),
    );
    check(
      'Q-1194 sell lines sum to the totals',
      [669_200, 581_600],
      quote?.options.map((o) =>
        (o.lines as Array<{ sellMinor: number }>).reduce((sum, l) => sum + l.sellMinor, 0),
      ),
    );
    check(
      'Q-1194 chargeable weight',
      480,
      quote?.chargeableWeightKg === null ? null : Number(quote?.chargeableWeightKg),
    );
    const quoteChecks = await quotesRepo.checksFor(scope, 'quote', payload.payload.quoteId);
    check('Q-1194 checks passed', 4, quoteChecks.filter((c) => c.result === 'pass').length);
    const stats = quote?.customerId
      ? await quotesRepo.customerQuoteStats(scope, quote.customerId, { now, timeZone: tz })
      : null;
    check(
      'Al Majid: quotes this year / won / % / usually picks',
      [31, 12, 39, 'cheapest'],
      [stats?.quotesThisYear, stats?.won, stats?.wonPercent, stats?.usuallyPicks],
    );
    check(
      'Q-1194 draft sends from quotes@',
      'quotes@khaleejcargo.ae',
      await messagesRepo.mailboxAddress(
        scope,
        payload.payload.message.channel === 'email' ? payload.payload.message.fromMailboxId : null,
      ),
    );
  }
  // Prices (09 §1.5, D3): the engine over the seeded rates gives Q-1194's two options.
  const lane = await pricingRepo.ratesForLane(scope, {
    mode: 'air',
    origins: ['AEDXB'],
    destinations: ['DEFRA'],
  });
  const charges = await pricingRepo.localChargesAt(scope, { mode: 'air', locations: ['AEDXB', 'DEFRA'] });
  const almajid = (await organizationsRepo.listOrganizations(scope, { kind: 'customer' })).find(
    (o) => o.name === 'Al Majid Trading',
  );
  const engine = buildOptions({
    mode: 'air',
    direction: 'export',
    originCode: 'AEDXB',
    destinationCode: 'DEFRA',
    incoterm: null,
    customerId: almajid?.id ?? null,
    chargeableQty: 480,
    containers: 0,
    volumeCbm: 2.88,
    currency: 'AED',
    fx: rules.invoices.fx,
    localCharges: charges,
    rates: lane.filter((r) => r.validFrom <= anchorDate(anchor, 2) && anchorDate(anchor, 2) <= r.validTo),
    marginRules: await pricingRepo.marginRulesOf(scope),
    defaultMarkupPercent: rules.pricing.defaultMarkupPercent,
    roundSellTo: rules.pricing.roundSellTo,
    maxOptions: rules.pricing.maxOptions,
    order: rules.pricing.defaultOptionOrder,
    usualPick: 'cheapest',
  });
  check(
    'Q-1194 from the seeded rates: cost / price per option',
    [
      [587_000, 669_200],
      [510_200, 581_600],
    ],
    engine.map((o) => [o.costMinor, o.totalMinor]),
  );

  // Reports (09 §1.5 Reports): the last full week's results.
  const report = await reportsRepo.latestReport(scope, 'week');
  const rm = (report?.metrics ?? {}) as {
    tasks?: number;
    hoursFreed?: number;
    errorsCaughtMinor?: number;
    table?: Array<{ key: string; before: string; now: string; change: string | null }>;
  };
  check(
    'weekly report: tasks / hours freed / errors caught',
    [3412, 186, 691_000],
    [rm.tasks, rm.hoursFreed, rm.errorsCaughtMinor],
  );
  check(
    'weekly report: before and after',
    [
      ['3 h 20 min', '14 min', '14× faster'],
      ['61%', '97%', '+36 points'],
      ['12%', '100%', 'every quote'],
      ['not measured', '19', 'new'],
      ['spot checks', '100%', 'all of them'],
    ],
    (rm.table ?? []).map((r) => [r.before, r.now, r.change]),
  );
  check(
    'weekly report has its narrative',
    true,
    report?.narrative !== null && report?.narrative !== undefined,
  );

  // The owner brief (09 §1.5): the seeded 07:30 brief's decisions, and today's figures so far (what
  // "Send brief now" shows at the demo moment).
  const owner = (await usersRepo.listUsers(scope)).find((u) => u.role === 'owner');
  const brief = owner ? await briefsRepo.latestBrief(scope, owner.id) : null;
  check(
    "today's 07:30 brief decisions",
    ['KCS-10318 invoice still missing, ship arrives Thursday', 'Desert Logistics invoice has no tax number'],
    ((brief?.content.decisions ?? []) as Array<{ title: string }>).map((d) => d.title),
  );
  const soFar = await metrics.briefFigures(
    scope,
    { start: localDay(now, tz).start, end: now },
    rules.invoices.fx,
  );
  check(
    'brief figures today: moved / delivered / requests / median / won / value / checked / flagged',
    [41, 3, 23, 720, 6, 1_840_000, 227, 312_000, 2],
    [
      soFar.shipmentsMoved,
      soFar.delivered,
      soFar.quoteRequests,
      soFar.medianFirstReplySeconds,
      soFar.quotesWon,
      soFar.wonValueMinor,
      soFar.checked,
      soFar.flaggedMinor,
      soFar.flaggedInvoices,
    ],
  );

  check(
    'every pending approval has a valid payload for its kind',
    [],
    pending.filter((a) => !parsePayload(a.kind, a.payload).ok).map((a) => a.title),
  );
  return { anchor, differences };
}
