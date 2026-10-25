import { describe, expect, it } from 'vitest';
import { costUsd } from './cost';

const table = {
  'gemini-flash': { inputPerMTokUsd: 0.3, outputPerMTokUsd: 2.5, cachedInputPerMTokUsd: 0.075 },
};

describe('costUsd', () => {
  it('prices input, cached input, output and thinking tokens', () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 0 }, 'gemini-flash', table)).toBe(0.3);
    expect(
      costUsd(
        { inputTokens: 1000, outputTokens: 200, thinkingTokens: 300, cachedTokens: 400 },
        'gemini-flash',
        table,
      ),
    ).toBe(0.00146);
  });

  it('matches versioned and prefixed model names, and is null for unknown models', () => {
    expect(costUsd({ inputTokens: 10, outputTokens: 0 }, 'models/gemini-flash-001', table)).toBe(0.000003);
    expect(costUsd({ inputTokens: 10, outputTokens: 0 }, 'fake:gemini-flash', table)).toBe(0.000003);
    expect(costUsd({ inputTokens: 10, outputTokens: 10 }, 'unknown-model', table)).toBeNull();
  });
});
