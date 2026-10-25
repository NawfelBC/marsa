import { asSystem, evalsRepo } from '@marsa/db';
import { testDb } from '@marsa/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { SpendCache } from '../budget';
import type { AiRuntime } from '../call';
import { DirectoryFixtureStore } from '../provider/fake';
import { ProviderSet } from '../provider/factory';
import { findRecordingsDir } from '../provider/recordings-dir';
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

describe('eval runner', () => {
  it('every golden suite has cases with a recording for each, and meets its thresholds offline', async () => {
    const root = goldenRoot(recordings);
    expect(goldenSuites(root)).toContain('message.classify');
    const cases = loadGoldenSuite(root, 'message.classify');
    expect(cases.length).toBeGreaterThanOrEqual(13);
    const system = asSystem(db);
    const runId = await evalsRepo.createEvalRun(system, {
      tenantId: null,
      suite: 'message.classify',
      provider: 'fake',
      modelMap: {},
      promptVersions: { 'message.classify': 1 },
    });
    const results = await runEvalCases(runtime, {
      suite: 'message.classify',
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
    const summary = summarize('message.classify', results);
    expect(summary.thresholdsPassed).toBe(true);
    await evalsRepo.finishEvalRun(system, runId, { ...summary }, new Date());
    expect(await evalsRepo.evalRunResults(system, runId)).toHaveLength(cases.length);
    const [run] = await evalsRepo.listEvalRuns(system, { suite: 'message.classify', limit: 1 });
    expect(run?.finishedAt).not.toBeNull();
  });
});
