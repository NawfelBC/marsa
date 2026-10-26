import { evalsRepo, type SystemDb } from '@marsa/db';
import type { Logger } from '@marsa/observability';
import type { AiRuntime } from '../call';
import { isPromptKey } from '../prompts/definitions';
import type { Tier } from '../provider/types';
import { loadGoldenSuite, type GoldenCase } from './golden';
import { runEvalCases, summarize, type CaseResult, type EvalSummary } from './runner';

// One suite's evaluation run, recorded in eval_runs and eval_results (06 §14): the same code for
// `pnpm eval` and the operator console's "Run suite" (the eval.run job, 07 §4.10).

export interface SuiteRun {
  runId: string;
  version: number;
  summary: EvalSummary;
  results: CaseResult[];
}

export async function runSuite(input: {
  runtime: AiRuntime;
  system: SystemDb;
  log: Logger;
  /** The golden sets' folder (packages/fixtures/golden). */
  root: string;
  suite: string;
  /** How the run is labelled ("fake", "gemini", "gemini (recorded)"). */
  providerLabel: string;
  models?: Partial<Record<Tier, string>>;
  promptVersion?: number;
  limit?: number;
  /** A company's golden test (D9); null for the shared golden sets. */
  tenantId?: string | null;
}): Promise<SuiteRun> {
  const { runtime, system, suite } = input;
  if (!isPromptKey(suite)) throw new Error(`Unknown prompt key ${suite}`);
  // Cases added from the operator console ("Add to golden set") run with the files' cases.
  const fromConsole: GoldenCase[] = (await evalsRepo.consoleCases(system, suite)).map((c) => ({
    id: `console-${c.id}`,
    input: c.inputRef,
    fields: c.expected as GoldenCase['fields'],
    tags: c.tags,
    source: 'console',
  }));
  const cases = [...loadGoldenSuite(input.root, suite), ...fromConsole].slice(0, input.limit);
  const version = runtime.registry.get(suite, input.promptVersion).version;
  const models = input.models ?? {};
  const runId = await evalsRepo.createEvalRun(system, {
    tenantId: input.tenantId ?? null,
    suite,
    provider: input.providerLabel,
    modelMap: Object.fromEntries(
      Object.entries(models).filter((e): e is [string, string] => typeof e[1] === 'string'),
    ),
    promptVersions: { [suite]: version },
  });
  const results = await runEvalCases(runtime, {
    suite,
    cases,
    ...(input.promptVersion !== undefined ? { promptVersion: input.promptVersion } : {}),
    models,
    onCase: async (r) => {
      await evalsRepo.recordEvalResult(system, {
        runId,
        caseId: r.id,
        passed: r.passed,
        score: r.fields.length ? r.fields.reduce((s, f) => s + f.score, 0) / r.fields.length : 0,
        fieldResults: Object.fromEntries(r.fields.map((f) => [f.field, f])),
        aiCallId: r.aiCallId,
      });
      input.log.info({ event: 'eval.case', suite, case: r.id, passed: r.passed, error: r.error });
    },
  });
  const costs = await evalsRepo.traceCosts(
    system,
    results.map((r) => r.traceId),
  );
  const summary = summarize(suite, results, costs);
  await evalsRepo.finishEvalRun(system, runId, { ...summary }, new Date());
  return { runId, version, summary, results };
}
