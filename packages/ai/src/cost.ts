import type { LlmUsage } from './provider/types';

// The only cost table in the codebase (06-ai-layer §5), overridable with AI_PRICING_JSON. Prices are
// list prices per million tokens at build time (recorded in DECISIONS); an unknown model costs null,
// never 0, and logs a warning.

export interface ModelPrice {
  inputPerMTokUsd: number;
  outputPerMTokUsd: number;
  cachedInputPerMTokUsd?: number;
}

export type PricingTable = Record<string, ModelPrice>;

/** Defaults; see DECISIONS for the date and source of these prices. */
export const DEFAULT_PRICING: PricingTable = {
  // Gemini paid-tier list prices on 2026-10-25 (ai.google.dev/gemini-api/docs/pricing). 3.8 Flash
  // doubles on 2027-01-01; update with B42 then.
  'gemini-3.8-flash': { inputPerMTokUsd: 0.75, outputPerMTokUsd: 3.75, cachedInputPerMTokUsd: 0.075 },
  'gemini-3.5-flash-lite': { inputPerMTokUsd: 0.3, outputPerMTokUsd: 2.5, cachedInputPerMTokUsd: 0.03 },
  'gemini-3.1-flash-lite': { inputPerMTokUsd: 0.25, outputPerMTokUsd: 1.5, cachedInputPerMTokUsd: 0.025 },
  'gemini-embedding-2': { inputPerMTokUsd: 0.2, outputPerMTokUsd: 0 },
};

/** Strips a provider prefix or a version suffix the API reports ("gemini-x-001" → "gemini-x"). */
function lookup(table: PricingTable, model: string): ModelPrice | null {
  const bare = model.replace(/^models\//, '').replace(/^fake:/, '');
  if (table[bare]) return table[bare];
  const prefix = Object.keys(table)
    .filter((k) => bare.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return prefix ? table[prefix]! : null;
}

/**
 * Cost in USD of one call; null when the model has no price. Thinking tokens are billed as output;
 * cached input at its own price when given.
 */
export function costUsd(usage: LlmUsage, model: string, table: PricingTable): number | null {
  const price = lookup(table, model);
  if (!price) return null;
  const cached = usage.cachedTokens ?? 0;
  const freshInput = Math.max(0, usage.inputTokens - cached);
  const output = usage.outputTokens + (usage.thinkingTokens ?? 0);
  const cost =
    (freshInput * price.inputPerMTokUsd +
      cached * (price.cachedInputPerMTokUsd ?? price.inputPerMTokUsd) +
      output * price.outputPerMTokUsd) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function pricingFrom(override: PricingTable | undefined): PricingTable {
  return { ...DEFAULT_PRICING, ...(override ?? {}) };
}
