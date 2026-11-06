import { anchorDate, anchorNow, CANONICAL_ANCHOR, type Anchor } from '@marsa/core/anchor';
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
import {
  amountText,
  cardState,
  laneText,
  lostSummary,
  pipelineColumn,
  pipelinePeriod,
  weightText,
  winRate,
  winRateBySpeed,
} from '@marsa/core/pipeline';
import { DEMO_CANONICAL, DEMO_RATE_MEMORY, DEMO_TENANT, Q1197_OBSERVATION } from '@marsa/fixtures';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../client';
import * as metrics from '../metrics';
import {
  approvalsRepo,
  briefsRepo,
  conciergeRepo,
  crewStatsRepo,
  knowledgeRepo,
  messagesRepo,
  organizationsRepo,
  pipelineRepo,
  pricingRepo,
  quotesRepo,
  rateMemoryRepo,
  reportsRepo,
  salesRepo,
  shipmentViewsRepo,
  supplierInvoicesRepo,
  tenantsRepo,
  usersRepo,
} from '../repos';
import { fromHandle, forTenant, systemContext } from '../scope';
import * as s from '../schema';
import { newTraceId } from '@marsa/core/trace';
import { localDateString, zonedTime } from '@marsa/core/time';
import type { DbHandle } from '../client';

// seed:verify (09 §1.6): recomputes every canonical value the screens show from the database, through
// the same query functions the UI uses, and reports each difference.

/** Checks whose values depend on where the anchor falls in the calendar, not only on the data. */
const CALENDAR_ITEM =
  /this month|last month|this week|this year|week \d+|October|September|weekly report|07:30 brief|VAT at risk|flagged by category/;

/**
 * Checks tied to the time of day: today's tasks so far are fewer when "now" is before 09:46, and just after
 * midnight the morning's work and a quote sent "2 h ago" cannot fall before the day starts, so the feed's
 * order and the relative time follow "now".
 */
const MORNING_ITEM =
  /^(tasks (since workday start|same window last week|delta %)|live crew activity|quotes: Zenith card)$/;

export interface VerifyDifference {
  item: string;
  expected: unknown;
  actual: unknown;
}

/** The anchor the demo tenant was last seeded with or moved to (its `demo.seeded` / `demo.shifted` row). */
export async function seededAnchor(db: Database, tenantId: string): Promise<Anchor | null> {
  const [row] = await db
    .select({ details: s.auditLog.details })
    .from(s.auditLog)
    .where(
      and(eq(s.auditLog.tenantId, tenantId), inArray(s.auditLog.action, ['demo.seeded', 'demo.shifted'])),
    )
    .orderBy(desc(s.auditLog.createdAt))
    .limit(1);
  return (row?.details.anchor as Anchor | undefined) ?? null;
}

export async function verifyDemoSeed(
  handle: DbHandle,
): Promise<{ anchor: Anchor; differences: VerifyDifference[]; dateDependent: VerifyDifference[] }> {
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
  const crew = await metrics.crewWorking(scope, localDay(now, tz));
  check(
    'crew hired / working',
    [c.missionControl.crewHired, c.missionControl.crewWorking],
    [crew.hired, crew.working],
  );
  check(
    '"All 8 crew members working" (continuous crew all working)',
    [8, 8],
    [crew.continuous, crew.working],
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
  // The Invoices list's views (design/screens/Invoices): the clean ones in today's batch, and the design's
  // four flags among what needs review (the day's INV-3307 joins them as the demo runs).
  const invoiceViews = await supplierInvoicesRepo.viewCounts(scope, {});
  check('invoices ready to post', c.invoices.readyToPost.count, invoiceViews.ready);
  const review = await supplierInvoicesRepo.listInvoices(scope, {
    view: 'review',
    filter: {},
    page: 1,
    pageSize: 50,
  });
  check(
    'invoices needing review include',
    c.invoices.needsReview,
    c.invoices.needsReview.filter((n) => review.rows.some((r) => r.invoiceNumber === n)),
  );
  const [faisal] = await database
    .select({ role: s.users.role, approvalLimitMinor: s.users.approvalLimitMinor })
    .from(s.users)
    .where(and(eq(s.users.tenantId, tenant.id), eq(s.users.email, 'faisal@kanzaracargo.ae')));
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
      'quotes@kanzaracargo.ae',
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

  // Quotes pipeline (09 §1.5): October against September, reply speed, the story cards.
  const qp = pipelinePeriod('month', now, tz);
  const [octStats, sepStats, octFigures, sepFigures] = await Promise.all([
    metrics.quoteRequestStats(scope, qp.current),
    metrics.quoteRequestStats(scope, qp.previous),
    pipelineRepo.periodFigures(scope, qp.current),
    pipelineRepo.periodFigures(scope, qp.previous),
  ]);
  check(
    'quotes: requests October / September, median first reply (s)',
    [386, 354, 840],
    [octStats.requests, sepStats.requests, octStats.medianFirstReplySeconds],
  );
  check(
    'quotes: win rate October / September, by reply speed',
    [27, 21, [34, 22, 11]],
    [
      winRate(octFigures.decided),
      winRate(sepFigures.decided),
      winRateBySpeed(octFigures.decided).map((b) => b.percent),
    ],
  );
  check(
    'quotes: lost this month and the top reasons',
    [41, 'Top reason: price (24), then transit time (9)'],
    [octFigures.lostReasons.length, lostSummary(octFigures.lostReasons)],
  );
  const list = (view: pipelineRepo.QuoteView, pageSize = 500) =>
    pipelineRepo.listQuotes(scope, { view, period: qp.current, filter: {}, page: 1, pageSize });
  const counts = await pipelineRepo.viewCounts(scope, { period: qp.current, filter: {} });
  const wonOct = await list('won', 1);
  const open = (await Promise.all([list('waiting'), list('sent'), list('followed_up')])).flatMap(
    (p) => p.rows,
  );
  const card = (pick: (q: (typeof open)[number]) => boolean) => {
    const q = [...open, ...wonOct.rows].find(pick);
    if (!q) return null;
    const st = cardState(q, now, tz);
    return [
      pipelineColumn(q),
      st.label,
      [laneText(q, tenant.country), weightText(q.chargeableWeightKg)].filter(Boolean).join(' · '),
      amountText(q.options, q.selectedOptionIndex) ?? st.detail,
    ];
  };
  check('quotes: won in October', 104, wonOct.total);
  check('quotes: won in October (tab)', 104, counts.won);
  check('quotes: lost in October (tab)', 41, counts.lost);
  // Al Majid's and Horizon's, and Q-1170 waiting for its per-leg supplier rates (B271, B275).
  check('quotes: drafted', 3, counts.waiting);
  check(
    'quotes: Al Majid card',
    ['drafted', 'Waiting for approval', 'Air · DXB → FRA · 480 kg', 'AED 5,816'],
    card((q) => q.number === 'Q-1194'),
  );
  check(
    'quotes: Horizon card',
    ['drafted', 'Waiting for partner rates', 'Sea · Jebel Ali → Nairobi door', '3 of 4 rates in'],
    card((q) => q.customerName === 'Horizon Foods' && q.status === 'pending_approval'),
  );
  check(
    'quotes: Zenith card',
    ['sent', 'Sent 2 h ago', 'Air · Shenzhen → DXB · 1.2 t', 'USD 4,960'],
    card((q) => q.customerName === 'Zenith Electronics' && q.originCode === 'CNSZX' && q.status === 'sent'),
  );
  check(
    'quotes: Desert Rose card',
    ['sent', 'Sent yesterday', 'Air · DXB → Almaty', 'AED 3,140'],
    card((q) => q.customerName === 'Desert Rose Cosmetics' && q.mode === 'air' && q.status === 'sent'),
  );
  check(
    'quotes: Bluewave card',
    ['followed_up', 'Follow-up drafted', 'Road · Jebel Ali → Riyadh', 'AED 6,100'],
    card((q) => q.number === 'Q-1182'),
  );
  check(
    'quotes: Gulf Steel card',
    ['followed_up', 'Customer asked for 2nd option', 'Breakbulk · Jebel Ali → Dammam'],
    card((q) => q.customerName === 'Gulf Steel Works LLC' && q.status === 'sent')?.slice(0, 3) ?? null,
  );
  const latestWon = wonOct.rows[0];
  check(
    'quotes: first Won card',
    ['Al Noor Trading LLC', 'Booked today', 'LCL · Jebel Ali → Mombasa', 'AED 2,480'],
    latestWon
      ? [
          latestWon.customerName,
          cardState(latestWon, now, tz).label,
          laneText(latestWon, tenant.country),
          amountText(latestWon.options, latestWon.selectedOptionIndex),
        ]
      : null,
  );

  // Reports (09 §1.5 Reports): the last full week's results.
  const report = await reportsRepo.latestReport(scope, 'week');
  const rm = (report?.metrics ?? {}) as {
    tasks?: number;
    hoursFreed?: number;
    errorsCaughtMinor?: number;
    table?: Array<{ key: string; before: string; now: string; change: string | null }>;
  };
  // No staff-time estimate is stored or shown (FEATURES-WOW §4): `hoursFreed` must be gone.
  check(
    'weekly report: tasks / no hours figure / errors caught',
    [3412, undefined, 691_000],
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

  // Customers gone quiet (09 §1.5 Quotes), as the Quotes page reads them: days in local calendar days.
  const localDays = (from: Date) =>
    Math.round(
      (Date.parse(`${localDateString(now, tz)}T00:00:00Z`) -
        Date.parse(`${localDateString(from, tz)}T00:00:00Z`)) /
        86_400_000,
    );
  check(
    'customers gone quiet: name / usually / days / lost volume / check-in ready',
    [
      ['Al Fajr Building Materials', '6 containers / month', 58, 'high', true],
      ['Oasis Medical Supplies', '4 air shipments / month', 41, 'medium', true],
      ['Pearl Home Furnishings', '2 containers / month', 37, 'medium', true],
    ],
    (await salesRepo.openCheckins(scope)).map((c) => [
      c.name,
      c.usually,
      localDays(c.lastShipmentAt),
      c.lostVolume,
      c.draft.to !== null,
    ]),
  );
  // The Sales Coordinator and Customer Service Officer cards (09 §1.5 Crew), counted since 00:00 (D11).
  const midnight = localDay(now, tz).start;
  check('follow-ups today', 5, await salesRepo.followupsDrafted(scope, midnight));
  const chats = await conciergeRepo.chatsSince(scope, midnight);
  check('WhatsApp chats today / handed to staff', [38, 4], [chats.chats, chats.handedOver]);
  check(
    'Pricing Officer October: approved without edits',
    84,
    (
      await metrics.approvedWithoutEdits(
        scope,
        { start: zonedTime(`${localDateString(now, tz).slice(0, 8)}01`, '00:00', tz), end: now },
        'pricing_officer',
      )
    ).percent,
  );

  // The Crew page's cards (09 §1.5 Crew).
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const monthStart = zonedTime(`${localDateString(now, tz).slice(0, 8)}01`, '00:00', tz);
  const link = await crewStatsRepo.linking(scope, { today: midnight, weekAgo });
  check(
    'Operations Coordinator: emails linked today / accuracy 7 days',
    [312, 99.1],
    [link.linkedToday, link.accuracyPercent],
  );
  check(
    'Shipment Controller: chases today / documents recovered 7 days',
    [9, 31],
    [
      await crewStatsRepo.actionCount(scope, 'chase.drafted', midnight),
      await crewStatsRepo.documentsRecovered(scope, weekAgo),
    ],
  );
  check(
    'Pricing Officer: quotes drafted today',
    23,
    await crewStatsRepo.actionCount(scope, 'quote.drafted', midnight),
  );
  // The Pricing Officer page (09 §1.5): October 352 drafted of 386, 34 handed to a person, 41 s to draft.
  const octoberPricing = await crewStatsRepo.pricingMonth(scope, { start: monthStart, end: now });
  const handed = octoberPricing.handovers.reduce((n, h) => n + h.count, 0);
  check(
    'Pricing Officer October: requests / drafted / handed to a person / median time to draft (s)',
    [386, 352, 34, 41],
    [octStats.requests, octStats.requests - handed, handed, octoberPricing.medianDraftSeconds],
  );
  const partners = await crewStatsRepo.partnerRequests(scope, new Date(now.getTime() - 30 * 86_400_000));
  check(
    'Procurement Officer: open requests / partners / median reply (min)',
    [6, 19, 160],
    [partners.openRequests, partners.partnersAsked, partners.medianReplyMinutes],
  );
  check(
    'Sales Coordinator: won after follow-up this month',
    17,
    await crewStatsRepo.wonAfterFollowup(scope, monthStart),
  );
  check(
    'Cost Controller teaser: unbilled spotted this week',
    60_000,
    await crewStatsRepo.unbilledHints(scope, weekAgo),
  );

  // The Knowledge Officer's sources (09 §1.6): 8 procedures, 12 customer rules, every chunk embedded.
  const sources = await knowledgeRepo.listSources(scope);
  check(
    'knowledge sources: procedures / customer rules (tied to a customer)',
    [8, 12, 12],
    [
      sources.filter((r) => r.source.kind === 'sop').length,
      sources.filter((r) => r.source.kind === 'customer_rule').length,
      sources.filter((r) => r.source.kind === 'customer_rule' && r.organizationName).length,
    ],
  );
  check('knowledge chunks without an embedding', 0, await knowledgeRepo.unembeddedChunks(scope));

  // M14: rate memory from the "Past emails (90 days)" import, and the Q-1197 lane: no sheet rate, a
  // partner's price remembered 12 days before the anchor.
  const memory = await rateMemoryRepo.memoryStats(scope);
  check(
    'rate memory: observed · confirmed',
    [DEMO_RATE_MEMORY.length, 0],
    [memory.observed, memory.confirmed],
  );
  const q1197 = Q1197_OBSERVATION;
  const [laneSheetRates, laneMemory] = await Promise.all([
    pricingRepo.ratesForLane(scope, {
      mode: q1197.mode,
      origins: [q1197.origin[0]],
      destinations: [q1197.destination[0]],
    }),
    rateMemoryRepo.observationsForLane(scope, {
      mode: q1197.mode,
      origins: [q1197.origin[0]],
      destinations: [q1197.destination[0]],
      since: new Date(0),
      timeZone: tz,
    }),
  ]);
  check(
    'Q-1197 lane: sheet rates · remembered USD 2,960/40HC from 12 days ago',
    [0, true],
    [
      laneSheetRates.length,
      laneMemory.some(
        (o) =>
          o.priceMinor === 296_000 &&
          o.unit === 'per_40hc' &&
          o.observedOn === anchorDate(anchor, -q1197.daysAgo),
      ),
    ],
  );

  check(
    'every pending approval has a valid payload for its kind',
    [],
    pending.filter((a) => !parsePayload(a.kind, a.payload).ok).map((a) => a.title),
  );
  // 09's values are those of the canonical anchor. Data moves by whole days with the anchor (09 §1.3),
  // so on another day the values tied to a calendar period (this month, a named week or month, the
  // weekly report) change with the day of the month: they are listed apart, not counted as wrong.
  // Before 09:46 the morning's tasks, which move with "now", partly fall before 07:00, so the counts
  // since 07:00 are smaller, and just after midnight the feed's order and "Sent 2 h ago" change: listed
  // apart too.
  const canonical = anchor.date === CANONICAL_ANCHOR.date && anchor.time === CANONICAL_ANCHOR.time;
  if (canonical) return { anchor, differences, dateDependent: [] };
  const early = anchor.time < CANONICAL_ANCHOR.time;
  const apart = (d: VerifyDifference) => CALENDAR_ITEM.test(d.item) || (early && MORNING_ITEM.test(d.item));
  return {
    anchor,
    differences: differences.filter((d) => !apart(d)),
    dateDependent: differences.filter(apart),
  };
}
