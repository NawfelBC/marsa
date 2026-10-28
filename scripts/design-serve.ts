// Starts the web app for visual comparison (pnpm design:serve): `next dev` on port 3200 against the seeded
// E2E database, with the E2E secrets and the business clock at the canonical anchor (Tue 27 Oct 2026,
// 09:46 Dubai), so screens show the same data as design/reference. `--seed` resets the database first.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import globalSetup from '../apps/web/e2e/global-setup';
import {
  E2E_AUTH_SECRET,
  E2E_DEMO_LOGIN_KEY,
  E2E_NOW,
  E2E_PASSWORD,
  TEST_DATABASE_URL,
} from '../apps/web/e2e/env';

const PORT = process.env.DESIGN_PORT ?? '3200';

async function main(): Promise<void> {
  if (process.argv.includes('--seed')) await globalSetup();
  const child = spawn('pnpm', ['exec', 'next', 'dev', '--port', PORT], {
    cwd: join(process.cwd(), 'apps/web'),
    stdio: 'inherit',
    env: {
      ...process.env,
      APP_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      AUTH_SECRET: E2E_AUTH_SECRET,
      APP_URL: `http://localhost:${PORT}`,
      DEMO_PASSWORD: E2E_PASSWORD,
      DEMO_LOGIN_KEY: E2E_DEMO_LOGIN_KEY,
      APP_NOW: E2E_NOW,
      SITE_WHATSAPP_NUMBER: '+971558077451',
      MAILER_DRIVER: 'smtp',
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      LOG_LEVEL: 'warn',
      NEXT_DEV_INDICATORS: 'off',
    },
  });
  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
