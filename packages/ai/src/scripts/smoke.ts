import { systemClock } from '@marsa/core/clock';
import { loadEnv } from '@marsa/core/env';
import { newTraceId } from '@marsa/core/trace';
import { asSystem, connect, opsRepo } from '@marsa/db';
import { createLogger } from '@marsa/observability';
import { callAi } from '../call';
import { createAiRuntime } from '../runtime';
import { SMOKE_CASES } from '../smoke';

// `pnpm ai:smoke [--provider=gemini|fake] [--record] [--tenant=<slug>]`: classifies the smoke messages
// through callAi for one tenant, so each call lands in ai_calls and shows in the console.
//   --provider=gemini   a live call (needs GEMINI_API_KEY and the AI_MODEL_* tiers)
//   --record            live calls through the fake provider in record mode: writes the recordings
//                       offline mode replays (packages/fixtures/recordings)
// Without flags the env decides (AI_PROVIDER, AI_OFFLINE_MODE). Exits non-zero when a call fails.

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
const providerArg = arg('provider');
if (providerArg !== undefined && providerArg !== 'gemini' && providerArg !== 'fake') {
  throw new Error('--provider must be gemini or fake');
}

const db = connect(env.DATABASE_URL, { max: 2, applicationName: 'marsa-ai-smoke' });
try {
  const slug = arg('tenant') ?? 'kanzara-cargo';
  const tenantId = await opsRepo.tenantIdBySlug(asSystem(db), slug);
  if (!tenantId) throw new Error(`No tenant "${slug}" (run pnpm db:seed)`);
  const runtime = createAiRuntime({
    env,
    db,
    clock: systemClock,
    log,
    provider: record ? 'fake' : providerArg,
    fakeMode: record ? 'record' : undefined,
  });
  let failures = 0;
  for (const c of SMOKE_CASES) {
    const outcome = await callAi(runtime, {
      ctx: { tenantId, traceId: newTraceId(), crewRoleKey: 'operations_coordinator' },
      promptKey: 'message.classify',
      input: c.input,
    });
    if (!outcome.ok) {
      failures++;
      log.error(
        { event: 'ai.smoke.failed', case: c.name, kind: outcome.error.kind, aiCallId: outcome.aiCallId },
        outcome.error.message,
      );
      continue;
    }
    const agrees = outcome.data.classification === c.expected;
    log.info(
      {
        event: 'ai.smoke.ok',
        case: c.name,
        model: outcome.model,
        classification: outcome.data.classification,
        expected: c.expected,
        confidence: outcome.confidence,
        aiCallId: outcome.aiCallId,
      },
      agrees ? 'classified as expected' : 'classified differently from the expectation',
    );
  }
  if (failures > 0) process.exitCode = 1;
} finally {
  await db.close();
}
