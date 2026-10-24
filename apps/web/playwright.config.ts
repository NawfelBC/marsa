import { defineConfig, devices } from '@playwright/test';

// E2E runs against the production build (`next start`) on its own port, with the test database
// (10-testing §3.4). Every spec runs at desktop 1440×900 and mobile 390×844 unless marked otherwise.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://marsa:marsa@localhost:5433/marsa_test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: `pnpm exec next start --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { APP_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, LOG_LEVEL: 'warn' },
  },
});
