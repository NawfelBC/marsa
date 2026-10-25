// Operator thresholds (07 §4.1 overview, §5 alerts): one table for the overview status dots and the
// alert job, overridable through OPS_THRESHOLDS_JSON.

/** A tenant's monthly AI budget when `ai_config.monthlyBudgetUsd` is not set (06 §12). */
export const DEFAULT_MONTHLY_AI_BUDGET_USD = 150;

/** Amber above `amber`, red above `red` (07 §4.1 states every threshold as "more than"). */
export interface Band {
  amber: number;
  red: number;
}

export interface OpsThresholds {
  overview: {
    /** Minutes since the last successful mail sync. */
    mailSyncMinutes: Band;
    /** Minutes the oldest queued job has waited. */
    queueOldestMinutes: Band;
    /** Failed jobs in the last 24 h. */
    failedJobs24h: Band;
    /** AI error rate (0–1), last 15 min or 24 h. */
    aiErrorRate: Band;
    /** Share (0–1) of the monthly AI budget spent. */
    aiBudgetShare: Band;
    /** The oldest pending approval: amber after 4 business hours, red after 1 business day. */
    approvalOldest: { amberBusinessMinutes: number; redBusinessDays: number };
    /** Messages and documents in needs_review. */
    needsReview: Band;
  };
  alerts: {
    failureSpike: { failures: number; windowMinutes: number; consecutiveSameJob: number };
    mailSyncStalledMinutes: number;
    mailSyncActiveHours: { from: number; to: number };
    aiErrorRate: { rate: number; windowMinutes: number; minCalls: number };
    /** 06 §12: one warning at 80 %, then reminders every hour while over 100 %. */
    aiBudget: { warning: number; critical: number; criticalRefireMinutes: number };
    webhookSignatureFailures: { failures: number; windowMinutes: number };
    briefMissedMinutes: number;
    queueBacklogMinutes: number;
    /** An active alert re-fires at most this often. */
    refireMinutes: number;
  };
  /** A worker without a heartbeat for this long shows the red banner. */
  workerSilentMinutes: number;
}

export const DEFAULT_OPS_THRESHOLDS: OpsThresholds = {
  overview: {
    mailSyncMinutes: { amber: 5, red: 15 },
    queueOldestMinutes: { amber: 5, red: 15 },
    failedJobs24h: { amber: 3, red: 10 },
    aiErrorRate: { amber: 0.02, red: 0.05 },
    aiBudgetShare: { amber: 0.8, red: 1 },
    approvalOldest: { amberBusinessMinutes: 4 * 60, redBusinessDays: 1 },
    needsReview: { amber: 10, red: 25 },
  },
  alerts: {
    failureSpike: { failures: 5, windowMinutes: 10, consecutiveSameJob: 3 },
    mailSyncStalledMinutes: 15,
    mailSyncActiveHours: { from: 6, to: 22 },
    aiErrorRate: { rate: 0.05, windowMinutes: 15, minCalls: 20 },
    aiBudget: { warning: 0.8, critical: 1, criticalRefireMinutes: 60 },
    webhookSignatureFailures: { failures: 3, windowMinutes: 10 },
    briefMissedMinutes: 15,
    queueBacklogMinutes: 15,
    refireMinutes: 30,
  },
  workerSilentMinutes: 2,
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function merge<T extends object>(base: T, override: DeepPartial<T> | undefined): T {
  if (!override) return base;
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(override)) {
    const current = out[key];
    out[key] =
      value && typeof value === 'object' && current && typeof current === 'object'
        ? merge(current as object, value as DeepPartial<object>)
        : value;
  }
  return out as T;
}

/** The defaults with an env override applied (OPS_THRESHOLDS_JSON, already parsed). */
export function opsThresholds(override?: DeepPartial<OpsThresholds>): OpsThresholds {
  return merge(DEFAULT_OPS_THRESHOLDS, override);
}
