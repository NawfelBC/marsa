import 'server-only';
import { localDay, periodSoFar, shortMonthName, untilReal } from '@marsa/core/metrics';
import { localDateString } from '@marsa/core/time';
import { briefsRepo, conciergeRepo, crewStatsRepo, metrics, salesRepo, type TenantDb } from '@marsa/db';
import { clock } from '@/lib/server';
import type { CrewFigures } from './view';

const DAY = 86_400_000;

/** Every figure the cards show (02 §2.10), each in its own window (D11: "Today" counts from 00:00). */
export async function crewFigures(
  scope: TenantDb,
  input: {
    now: Date;
    timeZone: string;
    currency: string;
    brief: { enabled: boolean; time: string; weeklyReportDay: string };
  },
): Promise<CrewFigures> {
  const { now, timeZone } = input;
  // Live rows of a demo whose clock runs behind real time count too (B159).
  const realNow = clock.now();
  const today = untilReal(localDay(now, timeZone), realNow);
  const month = untilReal(periodSoFar('month', now, timeZone, '00:00'), realNow);
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const [
    linking,
    checked,
    chasesToday,
    documentsRecovered,
    invoices,
    briefs,
    quotesToday,
    pricing,
    partners,
    followupsToday,
    wonAfterFollowup,
    chats,
    money,
    collections,
    tenders,
    knowledge,
    unbilledHintMinor,
  ] = await Promise.all([
    crewStatsRepo.linking(scope, { today: today.start, weekAgo }),
    metrics.checkedStats(scope, today),
    crewStatsRepo.actionCount(scope, 'chase.drafted', today.start),
    crewStatsRepo.documentsRecovered(scope, weekAgo),
    metrics.invoiceStats(scope, month),
    briefsRepo.recentBriefs(scope, 10),
    crewStatsRepo.actionCount(scope, 'quote.drafted', today.start),
    metrics.approvedWithoutEdits(scope, month, 'pricing_officer'),
    crewStatsRepo.partnerRequests(scope, new Date(now.getTime() - 30 * DAY)),
    salesRepo.followupsDrafted(scope, today.start),
    crewStatsRepo.wonAfterFollowup(scope, month.start),
    conciergeRepo.chatsSince(scope, today.start),
    crewStatsRepo.moneyFound(scope, month.start),
    crewStatsRepo.collections(scope, month.start),
    crewStatsRepo.tenderWork(scope, month.start),
    crewStatsRepo.knowledgeWork(scope, weekAgo),
    crewStatsRepo.unbilledHints(scope, weekAgo),
  ]);
  const todayDate = localDateString(now, timeZone);
  const sentToday = briefs.find((b) => b.forDate === todayDate && b.sentAt)?.sentAt ?? null;
  return {
    currency: input.currency,
    timeZone,
    monthShort: shortMonthName(now, timeZone),
    linking,
    checked,
    chasesToday,
    documentsRecovered,
    apFlaggedMonthMinor: invoices.moneyFlaggedMinor,
    brief: { ...input.brief, sentAt: sentToday },
    quotesToday,
    pricingUneditedPercent: pricing.percent,
    partners,
    followupsToday,
    wonAfterFollowup,
    chats,
    money,
    collections,
    tenders,
    knowledge,
    unbilledHintMinor,
  };
}
