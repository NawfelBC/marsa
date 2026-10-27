import { createAiRuntime, findRecordingsDir, goldenRoot, goldenSuites, runSuite } from '@marsa/ai';
import type { Clock } from '@marsa/core/clock';
import type { Env } from '@marsa/core/env';
import { asSystem, type Db } from '@marsa/db';
import type { JobName } from '@marsa/jobs';
import type { Logger } from '@marsa/observability';
import type { Job } from 'pg-boss';
import { z } from 'zod';

// eval.run (07 §4.10): the operator console's "Run suite", the same run as `pnpm eval` (recorded in
// eval_runs and eval_results; the console shows it). Recorded answers by default; the live provider only
// when asked and a key is set.

export const EVAL_JOB = 'eval.run' satisfies JobName;

const Payload = z.object({
  suite: z.string().min(1).max(80),
  provider: z.enum(['fake', 'gemini']).default('fake'),
  limit: z.number().int().min(1).max(500).optional(),
  // Set by the queue from the sender's context, never by the payload: a company's golden test (D9).
  tenantId: z.uuid().nullish(),
});

export function evalRunJob(deps: { db: Db; env: Env; clock: Clock; log: Logger }) {
  return async (job: Job<unknown>): Promise<void> => {
    const data = Payload.parse(job.data ?? {});
    if (data.tenantId && data.provider !== 'gemini')
      throw new Error("A company's golden test runs on the live model, not on recordings.");
    if (data.provider === 'gemini' && !deps.env.GEMINI_API_KEY)
      throw new Error('A live run needs GEMINI_API_KEY on the worker; run it on recordings instead.');
    const recordings = findRecordingsDir();
    if (!recordings) throw new Error('The golden sets are not in this image (packages/fixtures).');
    const root = goldenRoot(recordings);
    const suites = data.suite === 'all' ? goldenSuites(root) : [data.suite];
    const runtime = createAiRuntime({
      env: deps.env,
      db: deps.db,
      clock: deps.clock,
      log: deps.log,
      provider: data.provider,
      fakeMode: 'replay',
    });
    const providerLabel =
      data.provider === 'fake' || deps.env.AI_OFFLINE_MODE ? 'fake (recordings)' : 'gemini';
    for (const suite of suites) {
      const run = await runSuite({
        runtime,
        system: asSystem(deps.db),
        log: deps.log,
        root,
        suite,
        providerLabel,
        tenantId: data.tenantId ?? null,
        ...(data.limit ? { limit: data.limit } : {}),
      });
      deps.log.info({
        event: 'eval.finished',
        suite,
        runId: run.runId,
        passRate: run.summary.passRate,
        thresholds: run.summary.thresholdsPassed,
      });
    }
  };
}
