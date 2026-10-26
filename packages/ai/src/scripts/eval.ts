import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { systemClock } from '@marsa/core/clock';
import { loadEnv } from '@marsa/core/env';
import { localDateString } from '@marsa/core/time';
import { asSystem, connect, evalsRepo } from '@marsa/db';
import { createLogger } from '@marsa/observability';
import { goldenRoot, goldenSuites, loadGoldenSuite, type GoldenCase } from '../eval/golden';
import { renderReport } from '../eval/report';
import { runEvalCases, summarize } from '../eval/runner';
import { isPromptKey } from '../prompts/definitions';
import { findRecordingsDir } from '../provider/recordings-dir';
import { createAiRuntime } from '../runtime';
import type { Tier } from '../provider/types';

// `pnpm eval [--suite <promptKey|all>] [--provider gemini|fake] [--record] [--models fast=…,smart=…]
//            [--prompt-version N] [--limit N] [--report-dir docs/evals] [--tenant <uuid>]` (06 §14, 10-testing §4.2).
// `--tenant` records the run as that company's golden test: a crew member may be made Active only when
// each of its suites passed for the company in the last 30 days (D9).
// Each case runs through callAi(); the run is stored in eval_runs/eval_results and a markdown report is
// written. Exits 1 when a threshold fails. `--provider fake` replays recordings (CI); `--record` calls
// Gemini through the fake provider in record mode, refreshing the recordings.

const env = loadEnv();
const log = createLogger({
  service: 'script',
  env: env.APP_ENV,
  level: env.LOG_LEVEL,
  pretty: env.APP_ENV === 'development',
});
/** `--name=value` or `--name value`. */
const arg = (name: string): string | undefined => {
  const argv = process.argv;
  const inline = argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1]!.startsWith('--') ? argv[at + 1] : undefined;
};
const record = process.argv.includes('--record');
const provider = record ? 'fake' : (arg('provider') ?? env.AI_PROVIDER);
// AI_OFFLINE_MODE forces recorded answers whatever --provider says; the report must say so.
const providerLabel = record
  ? 'gemini (recorded)'
  : env.AI_OFFLINE_MODE
    ? `${provider} (offline: recordings)`
    : provider;
if (provider !== 'gemini' && provider !== 'fake') throw new Error('--provider must be gemini or fake');
const models = Object.fromEntries(
  (arg('models') ?? '')
    .split(',')
    .filter(Boolean)
    .map((pair) => pair.split('=') as [Tier, string]),
) as Partial<Record<Tier, string>>;
const promptVersion = arg('prompt-version') ? Number(arg('prompt-version')) : undefined;
const limit = arg('limit') ? Number(arg('limit')) : undefined;
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1))
  throw new Error('--limit must be a positive integer');
if (promptVersion !== undefined && (!Number.isInteger(promptVersion) || promptVersion < 1)) {
  throw new Error('--prompt-version must be a positive integer');
}
const tenantId = arg('tenant') ?? null;
if (tenantId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId))
  throw new Error('--tenant must be a company id (uuid)');
const recordings = findRecordingsDir();
if (!recordings) throw new Error('Run pnpm eval inside the workspace');
const root = goldenRoot(recordings);
const reportDir = arg('report-dir') ?? join(root, '..', '..', '..', 'docs', 'evals');

const db = connect(env.DATABASE_URL, { max: 2, applicationName: 'marsa-eval' });
let failed = false;
try {
  const runtime = createAiRuntime({
    env,
    db,
    clock: systemClock,
    log,
    provider,
    fakeMode: record ? 'record' : 'replay',
  });
  const wanted = arg('suite') ?? 'all';
  const suites = wanted === 'all' ? goldenSuites(root) : [wanted];
  for (const suite of suites) {
    if (!isPromptKey(suite)) throw new Error(`Unknown prompt key ${suite}`);
    const system = asSystem(db);
    const fromConsole: GoldenCase[] = (await evalsRepo.consoleCases(system, suite)).map((c) => ({
      id: `console-${c.id}`,
      input: c.inputRef,
      fields: c.expected as GoldenCase['fields'],
      tags: c.tags,
      source: 'console',
    }));
    const cases = [...loadGoldenSuite(root, suite), ...fromConsole].slice(0, limit);
    const version = runtime.registry.get(suite, promptVersion).version;
    const runId = await evalsRepo.createEvalRun(system, {
      tenantId,
      suite,
      provider: providerLabel,
      modelMap: Object.fromEntries(
        Object.entries(models).filter((e): e is [string, string] => typeof e[1] === 'string'),
      ),
      promptVersions: { [suite]: version },
    });
    const results = await runEvalCases(runtime, {
      suite,
      cases,
      promptVersion,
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
        log.info({ event: 'eval.case', suite, case: r.id, passed: r.passed, error: r.error });
      },
    });
    const costs = await evalsRepo.traceCosts(
      system,
      results.map((r) => r.traceId),
    );
    const summary = summarize(suite, results, costs);
    await evalsRepo.finishEvalRun(system, runId, { ...summary }, new Date());
    const date = localDateString(new Date(), 'Asia/Dubai');
    mkdirSync(reportDir, { recursive: true });
    const file = join(reportDir, `${date}-${suite}.md`);
    writeFileSync(
      file,
      renderReport({
        summary,
        results,
        date,
        provider: providerLabel,
        models,
        promptVersion: version,
        runId,
      }),
    );
    log[summary.thresholdsPassed ? 'info' : 'error'](
      {
        event: 'eval.finished',
        suite,
        passRate: summary.passRate,
        thresholds: summary.thresholdsPassed,
        report: file,
      },
      summary.thresholdsPassed ? 'thresholds met' : `thresholds not met: ${summary.failures.join('; ')}`,
    );
    if (!summary.thresholdsPassed) failed = true;
  }
} finally {
  await db.close();
}
if (failed) process.exitCode = 1;
