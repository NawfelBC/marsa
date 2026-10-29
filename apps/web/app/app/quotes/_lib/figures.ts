import 'server-only';
import { deltaPercent } from '@marsa/core/metrics';
import {
  lostSummary,
  pipelinePeriod,
  winRate,
  winRateBySpeed,
  type PipelinePeriod,
} from '@marsa/core/pipeline';
import type { Rules } from '@marsa/core/rules';
import { metrics, pipelineRepo, salesRepo, type TenantDb } from '@marsa/db';
import { quietRow, type QuietRow } from './view';

// The Quotes figures (02 §2.9, design/screens/Quotes side panel and PhoneQuotes): the period's requests,
// first reply against the baseline, win rate and win rate by reply speed, the lost reasons, and the
// customers gone quiet. Every figure comes from the database through core `pipeline`.

export interface QuoteFigures {
  period: PipelinePeriod;
  requests: number;
  requestsDelta: number | null;
  medianSeconds: number | null;
  /** The median first reply before Marsa (onboarding baseline), if the company gave one. */
  baselineSeconds: number | null;
  winRate: number | null;
  winRateDelta: number | null;
  speed: ReturnType<typeof winRateBySpeed>;
  /** "Top reason: price (24), then transit time (9)". */
  lostSummary: string | null;
  /** Regular customers who stopped shipping, with their check-in drafted (02 §3.8, D8). */
  quiet: QuietRow[];
}

export async function loadFigures(
  scope: TenantDb,
  input: { kind: 'week' | 'month'; now: Date; timeZone: string; rules: Rules; withCheckins: boolean },
): Promise<QuoteFigures> {
  const period = pipelinePeriod(input.kind, input.now, input.timeZone);
  const [figures, previousFigures, stats, previousStats, checkins] = await Promise.all([
    pipelineRepo.periodFigures(scope, period.current),
    pipelineRepo.periodFigures(scope, period.previous),
    metrics.quoteRequestStats(scope, period.current),
    metrics.quoteRequestStats(scope, period.previous),
    input.withCheckins ? salesRepo.openCheckins(scope) : Promise.resolve([]),
  ]);
  const rate = winRate(figures.decided);
  const previousRate = winRate(previousFigures.decided);
  const baseline = input.rules.baseline.metrics.medianFirstReplySeconds;
  return {
    period,
    requests: stats.requests,
    requestsDelta: previousStats.requests > 0 ? deltaPercent(stats.requests, previousStats.requests) : null,
    medianSeconds: stats.medianFirstReplySeconds,
    baselineSeconds: typeof baseline === 'number' ? baseline : null,
    winRate: rate,
    winRateDelta: rate !== null && previousRate !== null ? rate - previousRate : null,
    speed: winRateBySpeed(figures.decided),
    lostSummary: lostSummary(figures.lostReasons),
    quiet: checkins.map((c) => quietRow(c, input.now, input.timeZone)),
  };
}
