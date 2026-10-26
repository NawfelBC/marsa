import { describe, expect, it } from 'vitest';
import { ANSWER_CASES, KNOWLEDGE_CHUNKS } from './back-office';

// The knowledge golden set holds together: 25 cases, 8 unanswerable, and every answerable case has a
// passage that holds its answer among the chunks it gives.

describe('knowledge.answer golden set', () => {
  it('has 25 cases, 8 of them unanswerable', () => {
    expect(ANSWER_CASES).toHaveLength(25);
    expect(ANSWER_CASES.filter((c) => !c.grounded)).toHaveLength(8);
  });

  it('every answerable case can cite a passage it was given', () => {
    for (const c of ANSWER_CASES.filter((x) => x.grounded)) {
      expect(c.expectedCitations.length, c.slug).toBeGreaterThan(0);
      const given = c.chunks.map((x) => x.chunkId);
      expect(
        c.expectedCitations.some((id) => given.includes(id)),
        c.slug,
      ).toBe(true);
    }
    expect(new Set(KNOWLEDGE_CHUNKS.map((c) => c.chunkId)).size).toBe(KNOWLEDGE_CHUNKS.length);
  });
});
