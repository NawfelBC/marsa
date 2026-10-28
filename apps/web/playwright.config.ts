import { defineConfig, devices } from '@playwright/test';

// E2E runs against the production build (`next start`) on its own port, with the test database
// (10-testing §3.4). Every spec runs at desktop 1440×900 and mobile 390×844 unless marked otherwise.
import { E2E_AUTH_SECRET, E2E_DEMO_LOGIN_KEY, E2E_NOW, E2E_PASSWORD, TEST_DATABASE_URL } from './e2e/env';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const WORKER_PORT = Number(process.env.E2E_WORKER_PORT ?? 3102);

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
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
  webServer: [
    {
      command: `pnpm exec next start --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      env: {
        APP_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL,
        AUTH_SECRET: E2E_AUTH_SECRET,
        APP_URL: `http://localhost:${PORT}`,
        DEMO_PASSWORD: E2E_PASSWORD,
        DEMO_LOGIN_KEY: E2E_DEMO_LOGIN_KEY,
        APP_NOW: E2E_NOW,
        // The landing page's WhatsApp button number (same as the demo seed's support number).
        SITE_WHATSAPP_NUMBER: '+971558077451',
        MAILER_DRIVER: 'smtp',
        SMTP_HOST: process.env.SMTP_HOST ?? 'localhost',
        SMTP_PORT: process.env.SMTP_PORT ?? '1025',
        LOG_LEVEL: 'warn',
      },
    },
    // The worker runs the jobs a click starts (the approval executor), against the same test database.
    {
      command: 'pnpm --filter @marsa/worker start',
      url: `http://localhost:${WORKER_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: process.env.E2E_SERVER_LOGS ? 'pipe' : 'ignore',
      env: {
        APP_ENV: 'test',
        DATABASE_URL: TEST_DATABASE_URL,
        AUTH_SECRET: E2E_AUTH_SECRET,
        APP_URL: `http://localhost:${PORT}`,
        WORKER_HEALTH_PORT: String(WORKER_PORT),
        MAILER_DRIVER: 'smtp',
        SMTP_HOST: process.env.SMTP_HOST ?? 'localhost',
        SMTP_PORT: process.env.SMTP_PORT ?? '1025',
        LOG_LEVEL: 'warn',
      },
    },
  ],
});
