// The budget guard (06-ai-layer §12, D22): work never stops silently. At 80 % the operator is warned;
// at 100 % low-priority work waits; at the hard cap (150 % by default) everything but code-only paths
// waits until the operator lifts the hold.

export type BudgetState = 'ok' | 'warn' | 'hold_low' | 'hold_all';
export type PromptPriority = 'high' | 'low';

export function budgetState(
  spentUsd: number,
  monthlyBudgetUsd: number | null,
  hardCapPercent = 150,
): BudgetState {
  if (!monthlyBudgetUsd || monthlyBudgetUsd <= 0) return 'ok';
  const percent = (spentUsd / monthlyBudgetUsd) * 100;
  if (percent >= hardCapPercent) return 'hold_all';
  if (percent >= 100) return 'hold_low';
  if (percent >= 80) return 'warn';
  return 'ok';
}

/** Whether a call of this priority may run; a lifted hold (operator, 24 h) lets everything run. */
export function mayRun(state: BudgetState, priority: PromptPriority, holdLifted = false): boolean {
  if (holdLifted) return true;
  if (state === 'hold_all') return false;
  if (state === 'hold_low') return priority === 'high';
  return true;
}

/** A 60-second cache of month-to-date spend per tenant (one SQL sum per minute at most). */
export class SpendCache {
  private readonly entries = new Map<string, { usd: number; at: number }>();
  constructor(private readonly ttlMs = 60_000) {}

  async get(tenantId: string, now: number, load: () => Promise<number>): Promise<number> {
    const hit = this.entries.get(tenantId);
    if (hit && now - hit.at < this.ttlMs) return hit.usd;
    const usd = await load();
    this.entries.set(tenantId, { usd, at: now });
    return usd;
  }

  /** Adds a call's cost without waiting for the next load. */
  add(tenantId: string, usd: number) {
    const hit = this.entries.get(tenantId);
    if (hit) hit.usd += usd;
  }
}
