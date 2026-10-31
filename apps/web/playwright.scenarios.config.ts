import { defineConfig, devices } from '@playwright/test';
import { E2E_AUTH_SECRET, E2E_PASSWORD } from './e2e/env';
import { RECORD, SCENARIOS_DATABASE_URL } from './e2e/scenarios-env';

// `pnpm demo:check` (09 §3.3, M13): every demo scenario run from /ops/demo through the real web app and
// worker, offline from recordings (or recording them with SCENARIO_RECORD=1), on its own database,
// prepared by e2e/scenarios-prepare.ts before the servers start.

const PORT = Number(process.env.SCENARIOS_PORT ?? 3200);
const WORKER_PORT = Number(process.env.SCENARIOS_WORKER_PORT ?? 3202);

const ai: Record<string, string> = RECORD
  ? {
      AI_PROVIDER: 'fake',
      AI_FAKE_MODE: 'record',
      AI_OFFLINE_MODE: 'false',
      // SCENARIO_RECORD_MISSING=1: only a new scenario's prompts are recorded; the others keep theirs.
      AI_RECORD_ONLY_MISSING: process.env.SCENARIO_RECORD_MISSING === '1' ? 'true' : 'false',
    }
  : {
      AI_PROVIDER: 'fake',
      AI_FAKE_MODE: 'replay',
      AI_OFFLINE_MODE: 'true',
      // The check proves coverage, not pacing: answers come quickly.
      AI_OFFLINE_LATENCY_FACTOR: '0',
      AI_OFFLINE_MIN_LATENCY_MS: '100',
      // A call with no recording leaves its input here, to compare with the recordings.
      AI_FIXTURE_MISS_DIR: new URL('./test-results-scenarios/fixture-misses', import.meta.url).pathname,
    };
const common = {
  APP_ENV: 'test',
  DATABASE_URL: SCENARIOS_DATABASE_URL,
  AUTH_SECRET: E2E_AUTH_SECRET,
  APP_URL: `http://localhost:${PORT}`,
  DEMO_PASSWORD: E2E_PASSWORD,
  MAILER_DRIVER: 'smtp',
  SMTP_HOST: process.env.SMTP_HOST ?? 'localhost',
  SMTP_PORT: process.env.SMTP_PORT ?? '1025',
  LOG_LEVEL: 'warn',
  ...ai,
};

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.check\.ts$/,
  // Its own folder: a main E2E run cleans test-results/ at its start.
  outputDir: './test-results-scenarios',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : [['dot']],
  timeout: RECORD ? 30 * 60_000 : 10 * 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // A missing button fails in a minute, not at the end of the test's half hour.
    actionTimeout: 60_000,
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      command: `pnpm exec next start --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      env: common,
    },
    {
      command: 'pnpm --filter @marsa/worker start',
      url: `http://localhost:${WORKER_PORT}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      // No hourly scans mid-run: they would add work and change what later scenarios send the AI.
      env: { ...common, WORKER_HEALTH_PORT: String(WORKER_PORT), WORKER_SCHEDULES: 'false' },
    },
  ],
});
