import { asSystem, evalsRepo } from '@marsa/db';
import { testDb } from '@marsa/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { SpendCache } from '../budget';
import type { AiRuntime } from '../call';
import { DirectoryFixtureStore } from '../provider/fake';
import { ProviderSet } from '../provider/factory';
import { findRecordingsDir } from '../provider/recordings-dir';
import type { PromptKey } from '../prompts/definitions';
import { promptRegistry } from '../prompts/registry';
import { goldenRoot, goldenSuites, loadGoldenSuite } from './golden';
import { runEvalCases, summarize } from './runner';

// The eval wiring (06 §14) with the committed recordings: every golden case replays offline, scores,
// and is stored as an eval run.

const db = testDb();
afterAll(() => db.close());
const recordings = findRecordingsDir()!;

const runtime: AiRuntime = {
  db,
  providers: new ProviderSet(
    {
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'unused-offline',
      AI_OFFLINE_MODE: true,
      AI_FAKE_MODE: 'replay',
      GEMINI_INLINE_MAX_BYTES: 1024,
    },
    { fixtureStore: new DirectoryFixtureStore(recordings) },
  ),
  registry: promptRegistry(),
  pricing: {},
  now: () => new Date(),
  sleep: async () => {},
  spendCache: new SpendCache(0),
};

/**
 * Suites sized otherwise by 10-testing §4.1 (5 tender files; 150 locations in 3 calls) or not sized there
 * (B70: OCR 4 scans, rule proposals 10, query rewriting 12).
 */
const MINIMUM_CASES: Partial<Record<PromptKey, number>> = {
  'tender.map_columns': 5,
  'tender.normalize_locations': 3,
  'document.ocr_text': 4,
  // Five scans, each scoring every located field's box (51 boxes in all).
  'document.locate_fields': 5,
  'memory.propose_rule': 10,
  'knowledge.rewrite_query': 12,
};

describe('eval runner', () => {
  it('every golden suite has cases with a recording for each, and meets its thresholds offline', async () => {
    const root = goldenRoot(recordings);
    const suites = goldenSuites(root);
    expect(suites).toEqual(expect.arrayContaining(['message.classify', 'message.link_shipment']));
    for (const suite of suites as PromptKey[]) {
      const cases = loadGoldenSuite(root, suite);
      expect(cases.length, suite).toBeGreaterThanOrEqual(MINIMUM_CASES[suite] ?? 13);
      const system = asSystem(db);
      const runId = await evalsRepo.createEvalRun(system, {
        tenantId: null,
        suite,
        provider: 'fake',
        modelMap: {},
        promptVersions: { [suite]: runtime.registry.get(suite).version },
      });
      const results = await runEvalCases(runtime, {
        suite,
        cases,
        onCase: (r) =>
          evalsRepo.recordEvalResult(system, {
            runId,
            caseId: r.id,
            passed: r.passed,
            score: 1,
            fieldResults: {},
            aiCallId: r.aiCallId,
          }),
      });
      expect(results.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)).toEqual([]);
      const summary = summarize(suite, results);
      expect(summary.thresholdsPassed, `${suite}: ${summary.failures.join('; ')}`).toBe(true);
      await evalsRepo.finishEvalRun(system, runId, { ...summary }, new Date());
      expect(await evalsRepo.evalRunResults(system, runId)).toHaveLength(cases.length);
    }
    const [run] = await evalsRepo.listEvalRuns(asSystem(db), { suite: 'message.classify', limit: 1 });
    expect(run?.finishedAt).not.toBeNull();
  });
});
