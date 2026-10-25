// AI confidence routing (06 §8.3, the single source of truth, D18; 02 §4.2). The operator may override
// these per tenant (`ai_config.thresholds`); evals report against them.

export interface AiThresholds {
  /** At or above: accepted, used in checks and drafts; an AI link is written. */
  accepted: number;
  /** At or above (and below `accepted`): used but highlighted; AI-proposed actions go to a person. */
  review: number;
  /** A message classification below this goes to needs review. */
  classification: number;
}

export const DEFAULT_AI_THRESHOLDS: AiThresholds = { accepted: 0.85, review: 0.6, classification: 0.7 };

export type ConfidenceBand = 'accepted' | 'review' | 'unused';

export function confidenceBand(confidence: number, t: AiThresholds = DEFAULT_AI_THRESHOLDS): ConfidenceBand {
  if (confidence >= t.accepted) return 'accepted';
  if (confidence >= t.review) return 'review';
  return 'unused';
}

/** Tenant overrides, ignoring anything that is not a number between 0 and 1. */
export function aiThresholds(overrides: unknown): AiThresholds {
  const o = (overrides && typeof overrides === 'object' ? overrides : {}) as Record<string, unknown>;
  const pick = (key: keyof AiThresholds) => {
    const v = o[key];
    return typeof v === 'number' && v >= 0 && v <= 1 ? v : DEFAULT_AI_THRESHOLDS[key];
  };
  return { accepted: pick('accepted'), review: pick('review'), classification: pick('classification') };
}
