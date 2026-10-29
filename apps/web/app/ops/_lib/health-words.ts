import type { HealthKey, HealthLevel } from '@marsa/core/ops/health';

// A tenant's health in words for the Overview's table (design/screens/Ops "Health"): what is wrong, the
// worst first, so the row says why its dot is amber or red without opening the tenant.

const WORD: Record<HealthKey, string> = {
  mailSync: 'Mail sync late',
  queue: 'Queue backed up',
  failedJobs: 'Jobs failing',
  aiErrors: 'AI errors',
  aiBudget: 'AI budget',
  approvals: 'Approvals waiting',
  needsReview: 'Needs review',
  brief: 'Brief missed',
  connections: 'Connection error',
};

export function healthWords(metrics: Record<HealthKey, HealthLevel>): string {
  const keys = Object.keys(WORD) as HealthKey[];
  const named = [
    ...keys.filter((k) => metrics[k] === 'bad'),
    ...keys.filter((k) => metrics[k] === 'warn'),
  ].map((k) => WORD[k]);
  if (named.length === 0) return 'Healthy';
  return named.length > 2 ? `${named.slice(0, 2).join(', ')} +${named.length - 2}` : named.join(', ');
}
